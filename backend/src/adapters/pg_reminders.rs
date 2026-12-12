//! PostgreSQL adapter for scheduled daily NCh 2728 expiry & 30–60d CAPA efficacy reminders.
//! Evaluates every organization inside an isolated per-org RLS transaction.

use async_trait::async_trait;
use chrono::{Duration, NaiveDate};
use sqlx::{PgPool, Row};
use uuid::Uuid;

use crate::adapters::postgres::db_err;
use crate::ports::{OrgReminderSnapshot, PortResult, ReminderRepository};

#[derive(Clone)]
pub struct PgReminderRepository {
    pool: PgPool,
}

impl PgReminderRepository {
    pub fn new(pool: PgPool) -> Self {
        Self { pool }
    }
}

#[async_trait]
impl ReminderRepository for PgReminderRepository {
    async fn list_active_organization_ids(&self) -> PortResult<Vec<Uuid>> {
        let rows = sqlx::query("SELECT id FROM app_list_active_organization_ids()")
            .fetch_all(&self.pool)
            .await
            .map_err(db_err)?;
        Ok(rows.iter().map(|r| r.get("id")).collect())
    }

    async fn load_org_reminder_snapshot(
        &self,
        organization_id: Uuid,
        today: NaiveDate,
    ) -> PortResult<OrgReminderSnapshot> {
        let supplier_horizon = today + Duration::days(30);
        let efficacy_horizon = today + Duration::days(7);

        let mut tx = self.pool.begin().await.map_err(db_err)?;
        sqlx::query("SELECT set_config('app.current_organization_id', $1, true)")
            .bind(organization_id.to_string())
            .execute(&mut *tx)
            .await
            .map_err(db_err)?;

        let org_row =
            sqlx::query("SELECT legal_name, next_audit_date FROM organizations WHERE id = $1")
                .bind(organization_id)
                .fetch_one(&mut *tx)
                .await
                .map_err(db_err)?;
        let legal_name: String = org_row.get("legal_name");
        let next_audit_date: Option<NaiveDate> = org_row.get("next_audit_date");

        let pending_relators: i64 = sqlx::query_scalar(
            "SELECT COUNT(*)::bigint FROM relators \
             WHERE organization_id = $1 AND status <> 'habilitado'",
        )
        .bind(organization_id)
        .fetch_one(&mut *tx)
        .await
        .map_err(db_err)?;

        let expiring_suppliers: i64 = sqlx::query_scalar(
            "SELECT COUNT(*)::bigint FROM suppliers \
             WHERE organization_id = $1 \
               AND critical = true \
               AND (last_evaluated_at IS NULL \
                    OR next_evaluation_on IS NULL \
                    OR next_evaluation_on <= $2)",
        )
        .bind(organization_id)
        .bind(supplier_horizon)
        .fetch_one(&mut *tx)
        .await
        .map_err(db_err)?;

        let capa_row = sqlx::query(
            "SELECT COUNT(*) FILTER (WHERE status = 'pending_efficacy' \
                      AND efficacy_check_due_at IS NOT NULL \
                      AND efficacy_check_due_at <= $2)::bigint AS due_eff, \
                    COUNT(*) FILTER (WHERE status IN ('open', 'in_progress') \
                      AND due_on IS NOT NULL \
                      AND due_on < $3)::bigint AS overdue_open \
             FROM non_conformities WHERE organization_id = $1",
        )
        .bind(organization_id)
        .bind(efficacy_horizon)
        .bind(today)
        .fetch_one(&mut *tx)
        .await
        .map_err(db_err)?;

        let due_capa_efficacy: i64 = capa_row.get("due_eff");
        let overdue_capas: i64 = capa_row.get("overdue_open");

        tx.commit().await.map_err(db_err)?;

        Ok(OrgReminderSnapshot {
            organization_id,
            legal_name,
            pending_relators,
            expiring_suppliers,
            due_capa_efficacy,
            overdue_capas,
            next_audit_date,
        })
    }
}
