//! Application service for Phase 6 Consultant Partner Multi-OTEC Portfolio.
//! Strictly restricts visibility to OTECs linked via `memberships.role = 'consultant'`
//! and computes each OTEC's readiness inside an isolated per-org RLS transaction.

use std::sync::Arc;

use chrono::{Datelike, Utc};

use crate::domain::entities::{ConsultantAlert, ConsultantOtecSummary, ConsultantQuery, ListMeta};
use crate::domain::readiness::compute_readiness_score;
use crate::domain::tenant::TenantContext;
use crate::ports::{ConsultantRepository, PortError, PortResult};

pub struct ConsultantService {
    repo: Arc<dyn ConsultantRepository>,
}

impl ConsultantService {
    pub fn new(repo: Arc<dyn ConsultantRepository>) -> Self {
        Self { repo }
    }

    pub async fn list_portfolio(
        &self,
        ctx: &TenantContext,
        query: &ConsultantQuery,
    ) -> PortResult<(Vec<ConsultantOtecSummary>, ListMeta)> {
        let linked = self.repo.list_consultant_linked_orgs(ctx.user_id).await?;
        if linked.is_empty() {
            return Err(PortError::Forbidden);
        }

        let year = query.year.unwrap_or_else(|| Utc::now().year() as i16);
        let search_filter = query
            .search
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(str::to_lowercase);
        let tl_filter = query
            .traffic_light
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(str::to_lowercase);

        let mut summaries = Vec::with_capacity(linked.len());
        for org in linked {
            if let Some(ref needle) = search_filter {
                let matches_legal = org.legal_name.to_lowercase().contains(needle);
                let matches_brand = org
                    .brand_name
                    .as_deref()
                    .is_some_and(|b| b.to_lowercase().contains(needle));
                let matches_rut = org.rut.to_lowercase().contains(needle);
                if !(matches_legal || matches_brand || matches_rut) {
                    continue;
                }
            }

            let readiness_input = self
                .repo
                .load_org_readiness_for_consultant(ctx.user_id, org.organization_id, year)
                .await?;
            let report = compute_readiness_score(&readiness_input);

            if let Some(ref tl) = tl_filter {
                if report.traffic_light != *tl {
                    continue;
                }
            }

            let overdue_capas_count =
                readiness_input.overdue_open_capas + readiness_input.overdue_efficacy_checks;
            let pending_relators_count = readiness_input
                .total_relators
                .saturating_sub(readiness_input.habilitado_relators);
            let incomplete_course_runs_count = readiness_input
                .total_course_runs
                .saturating_sub(readiness_input.complete_course_runs);

            let mut alerts: Vec<ConsultantAlert> = report
                .gaps
                .iter()
                .map(|g| ConsultantAlert {
                    clause: g.clause,
                    severity: g.severity.clone(),
                    message: g.message.clone(),
                })
                .collect();
            alerts.sort_by(|a, b| {
                let rank = |s: &str| if s == "high" { 0u8 } else { 1u8 };
                rank(&a.severity)
                    .cmp(&rank(&b.severity))
                    .then_with(|| a.clause.cmp(&b.clause))
            });

            summaries.push(ConsultantOtecSummary {
                organization_id: org.organization_id,
                slug: org.slug,
                legal_name: org.legal_name,
                brand_name: org.brand_name,
                rut: org.rut,
                plan: org.plan,
                plan_status: org.plan_status,
                certifying_body: org.certifying_body,
                next_audit_date: org.next_audit_date,
                days_until_audit: report.days_until_audit,
                readiness_score: report.score,
                traffic_light: report.traffic_light,
                open_gaps_count: report.gaps.len(),
                overdue_capas_count,
                pending_relators_count,
                incomplete_course_runs_count,
                alerts,
            });
        }

        // Order by risk priority: lowest readiness_score first, then nearest next_audit_date, then name.
        summaries.sort_by(|a, b| {
            a.readiness_score
                .cmp(&b.readiness_score)
                .then_with(|| match (a.next_audit_date, b.next_audit_date) {
                    (Some(da), Some(db)) => da.cmp(&db),
                    (Some(_), None) => std::cmp::Ordering::Less,
                    (None, Some(_)) => std::cmp::Ordering::Greater,
                    (None, None) => std::cmp::Ordering::Equal,
                })
                .then_with(|| a.legal_name.cmp(&b.legal_name))
        });

        let total = summaries.len() as i64;
        let limit = query.normalized_limit();
        let offset = query.normalized_offset();
        let start = usize::try_from(offset).unwrap_or(0).min(summaries.len());
        let take = usize::try_from(limit).unwrap_or(50);
        let page = summaries.into_iter().skip(start).take(take).collect();

        Ok((
            page,
            ListMeta {
                total,
                limit,
                offset,
            },
        ))
    }
}

#[cfg(test)]
mod tests {
    use std::collections::HashMap;

    use async_trait::async_trait;
    use chrono::NaiveDate;
    use uuid::Uuid;

    use super::*;
    use crate::domain::entities::ConsultantLinkedOrg;
    use crate::domain::readiness::ReadinessInput;
    use crate::domain::tenant::Role;

    struct FakeConsultantRepo {
        linked: Vec<ConsultantLinkedOrg>,
        inputs: HashMap<Uuid, ReadinessInput>,
    }

    #[async_trait]
    impl ConsultantRepository for FakeConsultantRepo {
        async fn list_consultant_linked_orgs(
            &self,
            _user_id: Uuid,
        ) -> PortResult<Vec<ConsultantLinkedOrg>> {
            Ok(self.linked.clone())
        }

        async fn load_org_readiness_for_consultant(
            &self,
            _user_id: Uuid,
            organization_id: Uuid,
            _year: i16,
        ) -> PortResult<ReadinessInput> {
            self.inputs
                .get(&organization_id)
                .cloned()
                .ok_or(PortError::Forbidden)
        }
    }

    fn base_input(complete: bool) -> ReadinessInput {
        ReadinessInput {
            year: 2026,
            onboarding_completed: true,
            has_approved_pol_and_mtz: complete,
            has_quality_objectives: complete,
            total_relators: 3,
            habilitado_relators: if complete { 3 } else { 1 },
            total_critical_suppliers: 1,
            valid_critical_suppliers: 1,
            total_course_runs: 4,
            complete_course_runs: if complete { 4 } else { 2 },
            has_participant_surveys: true,
            has_completed_internal_audit: complete,
            has_approved_management_review: complete,
            overdue_open_capas: if complete { 0 } else { 2 },
            overdue_efficacy_checks: 0,
            next_audit_date: NaiveDate::from_ymd_opt(2026, 10, 15),
            now: Utc::now(),
        }
    }

    #[tokio::test]
    async fn non_consultant_receives_403_forbidden() {
        let svc = ConsultantService::new(Arc::new(FakeConsultantRepo {
            linked: vec![],
            inputs: HashMap::new(),
        }));
        let ctx = TenantContext {
            organization_id: Uuid::new_v4(),
            user_id: Uuid::new_v4(),
            role: Role::Owner,
        };
        let err = svc
            .list_portfolio(&ctx, &ConsultantQuery::default())
            .await
            .unwrap_err();
        assert!(matches!(err, PortError::Forbidden));
    }

    #[tokio::test]
    async fn portfolio_orders_lowest_readiness_first_and_filters_by_traffic_light() {
        let org_verde = Uuid::new_v4();
        let org_rojo = Uuid::new_v4();
        let mut inputs = HashMap::new();
        inputs.insert(org_verde, base_input(true));
        inputs.insert(org_rojo, base_input(false));

        let repo = FakeConsultantRepo {
            linked: vec![
                ConsultantLinkedOrg {
                    organization_id: org_verde,
                    slug: "otec-verde".to_owned(),
                    legal_name: "OTEC Verde SpA".to_owned(),
                    brand_name: Some("Verde".to_owned()),
                    rut: "76.111.111-1".to_owned(),
                    plan: "pro".to_owned(),
                    plan_status: "active".to_owned(),
                    certifying_body: Some("SGS".to_owned()),
                    next_audit_date: NaiveDate::from_ymd_opt(2026, 11, 1),
                },
                ConsultantLinkedOrg {
                    organization_id: org_rojo,
                    slug: "otec-riesgo".to_owned(),
                    legal_name: "OTEC Riesgo Ltda".to_owned(),
                    brand_name: Some("Riesgo".to_owned()),
                    rut: "76.222.222-2".to_owned(),
                    plan: "base".to_owned(),
                    plan_status: "active".to_owned(),
                    certifying_body: Some("AENOR".to_owned()),
                    next_audit_date: NaiveDate::from_ymd_opt(2026, 10, 15),
                },
            ],
            inputs,
        };
        let svc = ConsultantService::new(Arc::new(repo));
        let ctx = TenantContext {
            organization_id: org_verde,
            user_id: Uuid::new_v4(),
            role: Role::Consultant,
        };

        let (items, meta) = svc
            .list_portfolio(&ctx, &ConsultantQuery::default())
            .await
            .unwrap();
        assert_eq!(meta.total, 2);
        assert_eq!(items[0].organization_id, org_rojo);
        assert_eq!(items[0].traffic_light, "rojo");
        assert_eq!(items[0].overdue_capas_count, 2);
        assert_eq!(items[0].pending_relators_count, 2);
        assert_eq!(items[0].incomplete_course_runs_count, 2);
        assert_eq!(items[1].organization_id, org_verde);
        assert_eq!(items[1].readiness_score, 100);

        let (filtered, meta_f) = svc
            .list_portfolio(
                &ctx,
                &ConsultantQuery {
                    traffic_light: Some("verde".to_owned()),
                    ..ConsultantQuery::default()
                },
            )
            .await
            .unwrap();
        assert_eq!(meta_f.total, 1);
        assert_eq!(filtered[0].organization_id, org_verde);
    }
}
