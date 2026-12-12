//! Scheduled daily reminders use case triggered by EventBridge Scheduler
//! (`{"task":"daily_reminders"}`): relator/supplier expiry alerts,
//! 30–60d CAPA *Verificación de Eficacia* reminders, and audit countdown.

use std::sync::Arc;

use chrono::{NaiveDate, Utc};
use serde::Serialize;
use serde_json::json;
use uuid::Uuid;

use crate::domain::audit::AuditEvent;
use crate::ports::{
    AuditEventStore, IdempotencyClaim, IdempotencyStore, PortResult, ReminderRepository,
};

const REMINDER_IDEM_TTL_SECS: i64 = 48 * 60 * 60;

#[derive(Debug, Clone, Serialize)]
pub struct OrgReminderSummary {
    pub organization_id: Uuid,
    pub legal_name: String,
    pub pending_relators: i64,
    pub expiring_suppliers: i64,
    pub due_capa_efficacy: i64,
    pub overdue_capas: i64,
    pub days_until_audit: Option<i64>,
    pub audit_soon: bool,
    pub alert_count: i64,
    pub notified: bool,
}

#[derive(Debug, Clone, Serialize)]
pub struct DailyRemindersReport {
    pub task: &'static str,
    pub run_date: NaiveDate,
    pub organizations_checked: usize,
    pub organizations_notified: usize,
    pub total_alerts: i64,
    pub items: Vec<OrgReminderSummary>,
}

pub struct ReminderService {
    repo: Arc<dyn ReminderRepository>,
    idempotency: Arc<dyn IdempotencyStore>,
    audit: Arc<dyn AuditEventStore>,
}

impl ReminderService {
    pub fn new(
        repo: Arc<dyn ReminderRepository>,
        idempotency: Arc<dyn IdempotencyStore>,
        audit: Arc<dyn AuditEventStore>,
    ) -> Self {
        Self {
            repo,
            idempotency,
            audit,
        }
    }

    pub async fn run_daily_reminders(&self) -> PortResult<DailyRemindersReport> {
        let today = Utc::now().date_naive();
        self.run_for_date(today).await
    }

    pub async fn run_for_date(&self, today: NaiveDate) -> PortResult<DailyRemindersReport> {
        let org_ids = self.repo.list_active_organization_ids().await?;
        let mut items = Vec::with_capacity(org_ids.len());
        let mut organizations_notified: usize = 0;
        let mut total_alerts: i64 = 0;

        for org_id in &org_ids {
            let snap = self.repo.load_org_reminder_snapshot(*org_id, today).await?;
            let days_until_audit = snap.next_audit_date.map(|d| (d - today).num_days());
            let audit_soon = days_until_audit.is_some_and(|days| days <= 30);
            let alert_count = snap.pending_relators
                + snap.expiring_suppliers
                + snap.due_capa_efficacy
                + snap.overdue_capas
                + i64::from(audit_soon);

            let mut notified = false;
            if alert_count > 0 {
                let idem_key = format!("{org_id}#{today}");
                let claim = self
                    .idempotency
                    .try_claim(
                        "reminders",
                        &idem_key,
                        &json!({ "run_date": today.to_string(), "alerts": alert_count }),
                        REMINDER_IDEM_TTL_SECS,
                    )
                    .await?;

                if matches!(claim, IdempotencyClaim::Claimed) {
                    let event = AuditEvent::new(
                        *org_id,
                        9,
                        "daily_reminders_evaluated",
                        None,
                        "organization",
                        &org_id.to_string(),
                        json!({
                            "run_date": today.to_string(),
                            "pending_relators": snap.pending_relators,
                            "expiring_suppliers": snap.expiring_suppliers,
                            "due_capa_efficacy": snap.due_capa_efficacy,
                            "overdue_capas": snap.overdue_capas,
                            "days_until_audit": days_until_audit,
                            "audit_soon": audit_soon,
                        }),
                    );
                    self.audit.append(&event).await?;
                    notified = true;
                    organizations_notified += 1;
                }
            }

            total_alerts += alert_count;
            items.push(OrgReminderSummary {
                organization_id: *org_id,
                legal_name: snap.legal_name,
                pending_relators: snap.pending_relators,
                expiring_suppliers: snap.expiring_suppliers,
                due_capa_efficacy: snap.due_capa_efficacy,
                overdue_capas: snap.overdue_capas,
                days_until_audit,
                audit_soon,
                alert_count,
                notified,
            });
        }

        Ok(DailyRemindersReport {
            task: "daily_reminders",
            run_date: today,
            organizations_checked: org_ids.len(),
            organizations_notified,
            total_alerts,
            items,
        })
    }
}

#[cfg(test)]
mod tests {
    use std::collections::HashMap;
    use std::sync::Mutex;

    use async_trait::async_trait;

    use super::*;
    use crate::ports::{OrgReminderSnapshot, PortError};

    struct FakeReminderRepo {
        snaps: HashMap<Uuid, OrgReminderSnapshot>,
    }

    #[async_trait]
    impl ReminderRepository for FakeReminderRepo {
        async fn list_active_organization_ids(&self) -> PortResult<Vec<Uuid>> {
            Ok(self.snaps.keys().copied().collect())
        }

        async fn load_org_reminder_snapshot(
            &self,
            organization_id: Uuid,
            _today: NaiveDate,
        ) -> PortResult<OrgReminderSnapshot> {
            self.snaps
                .get(&organization_id)
                .cloned()
                .ok_or(PortError::NotFound)
        }
    }

    struct FakeIdem(Mutex<HashMap<String, serde_json::Value>>);
    #[async_trait]
    impl IdempotencyStore for FakeIdem {
        async fn try_claim(
            &self,
            scope: &str,
            key: &str,
            payload: &serde_json::Value,
            _ttl: i64,
        ) -> PortResult<IdempotencyClaim> {
            let full = format!("{scope}#{key}");
            let mut m = self.0.lock().unwrap();
            if let Some(prev) = m.get(&full) {
                return Ok(IdempotencyClaim::AlreadyExists(Some(prev.clone())));
            }
            m.insert(full, payload.clone());
            Ok(IdempotencyClaim::Claimed)
        }
    }

    struct FakeAudit(Mutex<Vec<AuditEvent>>);
    #[async_trait]
    impl AuditEventStore for FakeAudit {
        async fn append(&self, event: &AuditEvent) -> PortResult<()> {
            self.0.lock().unwrap().push(event.clone());
            Ok(())
        }
        async fn list_recent(&self, _org: Uuid, _limit: i32) -> PortResult<Vec<AuditEvent>> {
            Ok(vec![])
        }
        async fn list_by_clause(
            &self,
            _org: Uuid,
            _c: u8,
            _limit: i32,
        ) -> PortResult<Vec<AuditEvent>> {
            Ok(vec![])
        }
    }

    #[tokio::test]
    async fn daily_reminders_notifies_orgs_with_alerts_idempotently_and_skips_clean_orgs() {
        let today = NaiveDate::from_ymd_opt(2026, 6, 15).unwrap();
        let org_alerts = Uuid::new_v4();
        let org_clean = Uuid::new_v4();

        let mut snaps = HashMap::new();
        snaps.insert(
            org_alerts,
            OrgReminderSnapshot {
                organization_id: org_alerts,
                legal_name: "OTEC Alertas SpA".to_owned(),
                pending_relators: 2,
                expiring_suppliers: 1,
                due_capa_efficacy: 1,
                overdue_capas: 0,
                next_audit_date: NaiveDate::from_ymd_opt(2026, 7, 1),
            },
        );
        snaps.insert(
            org_clean,
            OrgReminderSnapshot {
                organization_id: org_clean,
                legal_name: "OTEC Al Día SpA".to_owned(),
                pending_relators: 0,
                expiring_suppliers: 0,
                due_capa_efficacy: 0,
                overdue_capas: 0,
                next_audit_date: NaiveDate::from_ymd_opt(2026, 11, 1),
            },
        );

        let audit = Arc::new(FakeAudit(Mutex::new(vec![])));
        let svc = ReminderService::new(
            Arc::new(FakeReminderRepo { snaps }),
            Arc::new(FakeIdem(Mutex::new(HashMap::new()))),
            audit.clone(),
        );

        let r1 = svc.run_for_date(today).await.unwrap();
        assert_eq!(r1.organizations_checked, 2);
        assert_eq!(r1.organizations_notified, 1);
        assert_eq!(r1.total_alerts, 5); // 2 relators + 1 supplier + 1 efficacy + 1 audit_soon
        assert_eq!(audit.0.lock().unwrap().len(), 1);
        assert_eq!(
            audit.0.lock().unwrap()[0].action,
            "daily_reminders_evaluated"
        );

        // Same-day replay is idempotent -> 0 new audit events
        let r2 = svc.run_for_date(today).await.unwrap();
        assert_eq!(r2.organizations_notified, 0);
        assert_eq!(audit.0.lock().unwrap().len(), 1);
    }
}
