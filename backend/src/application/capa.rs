use std::sync::Arc;

use async_trait::async_trait;
use chrono::{Datelike, Duration, Utc};
use serde_json::json;
use uuid::Uuid;

use crate::domain::audit::AuditEvent;
use crate::domain::entities::{
    CreateCapaInput, CreateInternalAuditInput, InternalAudit, InternalAuditFinding, ListQuery,
    ManagementReview, NonConformity, UpdateCapaInput, UpdateInternalAuditInput,
    UpdateManagementReviewInput,
};
use crate::domain::readiness::validate_capa_transition;
use crate::domain::tenant::TenantContext;
use crate::ports::{AuditEventStore, CapaAuditRepository, PortError, PortResult, ReadinessCache};

/// Extended read/aggregation queries for CAPA, Internal Audits & Management Reviews.
#[async_trait]
pub trait CapaExtStore: Send + Sync {
    async fn get_capa(&self, ctx: &TenantContext, capa_id: Uuid) -> PortResult<NonConformity>;
    async fn get_internal_audit(
        &self,
        ctx: &TenantContext,
        audit_id: Uuid,
    ) -> PortResult<InternalAudit>;
    async fn get_management_review(
        &self,
        ctx: &TenantContext,
        review_id: Uuid,
    ) -> PortResult<ManagementReview>;
    async fn aggregate_management_review_inputs(
        &self,
        ctx: &TenantContext,
        year: i16,
    ) -> PortResult<serde_json::Value>;
}

pub struct CapaService {
    repo: Arc<dyn CapaAuditRepository>,
    ext: Arc<dyn CapaExtStore>,
    audit: Arc<dyn AuditEventStore>,
    readiness_cache: Arc<dyn ReadinessCache>,
}

impl CapaService {
    pub fn new(
        repo: Arc<dyn CapaAuditRepository>,
        ext: Arc<dyn CapaExtStore>,
        audit: Arc<dyn AuditEventStore>,
        readiness_cache: Arc<dyn ReadinessCache>,
    ) -> Self {
        Self {
            repo,
            ext,
            audit,
            readiness_cache,
        }
    }

    pub async fn list_capas(
        &self,
        ctx: &TenantContext,
        query: &ListQuery,
    ) -> PortResult<Vec<NonConformity>> {
        self.repo.list_capas(ctx, query).await
    }

    pub async fn create_capa(
        &self,
        ctx: &TenantContext,
        input: CreateCapaInput,
    ) -> PortResult<NonConformity> {
        if !(4..=10).contains(&input.clause) {
            return Err(PortError::Validation(
                "La cláusula NCh 2728 debe estar entre 4 y 10".to_owned(),
            ));
        }
        if !matches!(
            input.origin.as_str(),
            "complaint" | "survey" | "internal_audit" | "external_audit" | "other"
        ) {
            return Err(PortError::Validation("Origen CAPA inválido".to_owned()));
        }
        if input.description.trim().is_empty() {
            return Err(PortError::Validation(
                "La descripción de la No Conformidad es obligatoria".to_owned(),
            ));
        }

        let created = self.repo.create_capa(ctx, &input).await?;
        let event = AuditEvent::new(
            ctx.organization_id,
            u8::try_from(created.clause).unwrap_or(10),
            "capa_created",
            Some(ctx.user_id),
            "non_conformity",
            &created.id.to_string(),
            json!({ "origin": created.origin, "clause": created.clause }),
        );
        self.audit.append(&event).await?;
        let _ = self
            .readiness_cache
            .invalidate(ctx.organization_id, Utc::now().year())
            .await;
        Ok(created)
    }

    pub async fn update_capa(
        &self,
        ctx: &TenantContext,
        capa_id: Uuid,
        input: UpdateCapaInput,
    ) -> PortResult<NonConformity> {
        let current = self.ext.get_capa(ctx, capa_id).await?;
        let next_status = input.status.as_deref().unwrap_or(&current.status);
        let due_at = input
            .efficacy_check_due_at
            .or(current.efficacy_check_due_at);
        validate_capa_transition(
            &current.status,
            next_status,
            due_at,
            None,
            Utc::now().date_naive(),
        )
        .map_err(PortError::Validation)?;

        let updated = self.repo.update_capa(ctx, capa_id, &input).await?;
        let _ = self
            .readiness_cache
            .invalidate(ctx.organization_id, Utc::now().year())
            .await;
        Ok(updated)
    }

    pub async fn verify_capa_efficacy(
        &self,
        ctx: &TenantContext,
        capa_id: Uuid,
        efficacy_result: String,
    ) -> PortResult<NonConformity> {
        if !ctx.can_approve_quality() {
            return Err(PortError::Forbidden);
        }
        let current = self.ext.get_capa(ctx, capa_id).await?;
        validate_capa_transition(
            &current.status,
            "closed",
            current.efficacy_check_due_at,
            Some(&efficacy_result),
            Utc::now().date_naive(),
        )
        .map_err(PortError::Validation)?;

        let closed = self
            .repo
            .verify_capa_efficacy(ctx, capa_id, efficacy_result.trim())
            .await?;
        let event = AuditEvent::new(
            ctx.organization_id,
            10,
            "capa_efficacy_verified",
            Some(ctx.user_id),
            "non_conformity",
            &closed.id.to_string(),
            json!({ "efficacy_result": efficacy_result.trim() }),
        );
        self.audit.append(&event).await?;
        let _ = self
            .readiness_cache
            .invalidate(ctx.organization_id, Utc::now().year())
            .await;
        Ok(closed)
    }

    pub async fn list_internal_audits(
        &self,
        ctx: &TenantContext,
    ) -> PortResult<Vec<InternalAudit>> {
        self.repo.list_internal_audits(ctx).await
    }

    pub async fn create_internal_audit(
        &self,
        ctx: &TenantContext,
        input: CreateInternalAuditInput,
    ) -> PortResult<InternalAudit> {
        if input.auditor_name.trim().is_empty() {
            return Err(PortError::Validation(
                "El nombre del auditor interno es obligatorio".to_owned(),
            ));
        }
        let audit = self.repo.create_internal_audit(ctx, &input).await?;
        let _ = self
            .readiness_cache
            .invalidate(ctx.organization_id, i32::from(audit.year))
            .await;
        Ok(audit)
    }

    pub async fn update_internal_audit(
        &self,
        ctx: &TenantContext,
        audit_id: Uuid,
        input: UpdateInternalAuditInput,
    ) -> PortResult<InternalAudit> {
        if let Some(st) = input.status.as_deref() {
            if !matches!(st, "planned" | "in_progress" | "completed") {
                return Err(PortError::Validation(
                    "Estado de auditoría interna inválido".to_owned(),
                ));
            }
        }
        let updated = self
            .repo
            .update_internal_audit(ctx, audit_id, &input)
            .await?;
        let _ = self
            .readiness_cache
            .invalidate(ctx.organization_id, i32::from(updated.year))
            .await;
        Ok(updated)
    }

    pub async fn promote_finding_to_capa(
        &self,
        ctx: &TenantContext,
        audit_id: Uuid,
        finding_id: &str,
    ) -> PortResult<NonConformity> {
        let audit = self.ext.get_internal_audit(ctx, audit_id).await?;
        let mut findings: Vec<InternalAuditFinding> =
            serde_json::from_value(audit.findings.clone())
                .map_err(|e| PortError::Internal(format!("invalid findings json: {e}")))?;

        let idx = findings
            .iter()
            .position(|f| f.id == finding_id)
            .ok_or(PortError::NotFound)?;

        if findings[idx].promoted_capa_id.is_some() {
            return Err(PortError::Conflict(
                "Este hallazgo ya fue promovido a una No Conformidad".to_owned(),
            ));
        }

        let desc = if findings[idx].notes.trim().is_empty() {
            format!(
                "Hallazgo auditoría interna ({}): {}",
                findings[idx].id, findings[idx].requirement
            )
        } else {
            findings[idx].notes.clone()
        };
        let clause = findings[idx].clause;

        let capa = self
            .repo
            .create_capa(
                ctx,
                &CreateCapaInput {
                    origin: "internal_audit".to_owned(),
                    clause,
                    description: desc,
                    course_run_id: None,
                    due_on: Some(Utc::now().date_naive() + Duration::days(30)),
                },
            )
            .await?;

        findings[idx].promoted_capa_id = Some(capa.id);
        let findings_json =
            serde_json::to_value(&findings).map_err(|e| PortError::Internal(e.to_string()))?;
        self.repo
            .update_internal_audit(
                ctx,
                audit_id,
                &UpdateInternalAuditInput {
                    performed_on: None,
                    findings: Some(findings_json),
                    status: None,
                },
            )
            .await?;

        let event = AuditEvent::new(
            ctx.organization_id,
            10,
            "audit_finding_promoted_to_capa",
            Some(ctx.user_id),
            "non_conformity",
            &capa.id.to_string(),
            json!({ "internal_audit_id": audit_id, "finding_id": finding_id, "clause": clause }),
        );
        self.audit.append(&event).await?;
        let _ = self
            .readiness_cache
            .invalidate(ctx.organization_id, Utc::now().year())
            .await;

        Ok(capa)
    }

    pub async fn list_management_reviews(
        &self,
        ctx: &TenantContext,
    ) -> PortResult<Vec<ManagementReview>> {
        self.repo.list_management_reviews(ctx).await
    }

    pub async fn generate_management_review(
        &self,
        ctx: &TenantContext,
        year: i16,
    ) -> PortResult<ManagementReview> {
        let inputs = self
            .ext
            .aggregate_management_review_inputs(ctx, year)
            .await?;
        self.repo.upsert_management_review(ctx, year, &inputs).await
    }

    pub async fn update_management_review(
        &self,
        ctx: &TenantContext,
        review_id: Uuid,
        input: UpdateManagementReviewInput,
    ) -> PortResult<ManagementReview> {
        let existing = self.ext.get_management_review(ctx, review_id).await?;
        if existing.approved_at.is_some() {
            return Err(PortError::Conflict(
                "La Revisión por la Dirección ya está aprobada y bloqueada.".to_owned(),
            ));
        }
        self.repo
            .update_management_review(ctx, review_id, &input)
            .await
    }

    pub async fn approve_management_review(
        &self,
        ctx: &TenantContext,
        review_id: Uuid,
    ) -> PortResult<ManagementReview> {
        if !ctx.can_manage_organization() {
            return Err(PortError::Forbidden);
        }
        let approved = self.repo.approve_management_review(ctx, review_id).await?;
        let event = AuditEvent::new(
            ctx.organization_id,
            9,
            "management_review_approved",
            Some(ctx.user_id),
            "management_review",
            &approved.id.to_string(),
            json!({ "year": approved.year }),
        );
        self.audit.append(&event).await?;
        let _ = self
            .readiness_cache
            .invalidate(ctx.organization_id, i32::from(approved.year))
            .await;
        Ok(approved)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::Mutex;

    use crate::domain::entities::{AuditRoom, CreateAuditRoomInput, ReadinessReport};
    use crate::domain::tenant::Role;

    struct FakeCapaRepo {
        capa: Mutex<NonConformity>,
        review: Mutex<ManagementReview>,
    }

    #[async_trait]
    impl CapaAuditRepository for FakeCapaRepo {
        async fn list_capas(
            &self,
            _ctx: &TenantContext,
            _q: &ListQuery,
        ) -> PortResult<Vec<NonConformity>> {
            Ok(vec![self.capa.lock().unwrap().clone()])
        }
        async fn create_capa(
            &self,
            _ctx: &TenantContext,
            _input: &CreateCapaInput,
        ) -> PortResult<NonConformity> {
            Ok(self.capa.lock().unwrap().clone())
        }
        async fn update_capa(
            &self,
            _ctx: &TenantContext,
            _id: Uuid,
            input: &UpdateCapaInput,
        ) -> PortResult<NonConformity> {
            let mut c = self.capa.lock().unwrap();
            if let Some(st) = &input.status {
                c.status = st.clone();
            }
            if let Some(d) = input.efficacy_check_due_at {
                c.efficacy_check_due_at = Some(d);
            }
            Ok(c.clone())
        }
        async fn verify_capa_efficacy(
            &self,
            _ctx: &TenantContext,
            _id: Uuid,
            efficacy_result: &str,
        ) -> PortResult<NonConformity> {
            let mut c = self.capa.lock().unwrap();
            c.status = "closed".to_owned();
            c.efficacy_result = Some(efficacy_result.to_owned());
            c.efficacy_verified_at = Some(Utc::now());
            c.resolved_at = Some(Utc::now());
            Ok(c.clone())
        }
        async fn list_internal_audits(
            &self,
            _ctx: &TenantContext,
        ) -> PortResult<Vec<InternalAudit>> {
            Ok(vec![])
        }
        async fn create_internal_audit(
            &self,
            _ctx: &TenantContext,
            _input: &CreateInternalAuditInput,
        ) -> PortResult<InternalAudit> {
            Err(PortError::NotFound)
        }
        async fn update_internal_audit(
            &self,
            _ctx: &TenantContext,
            _id: Uuid,
            _input: &UpdateInternalAuditInput,
        ) -> PortResult<InternalAudit> {
            Err(PortError::NotFound)
        }
        async fn list_management_reviews(
            &self,
            _ctx: &TenantContext,
        ) -> PortResult<Vec<ManagementReview>> {
            Ok(vec![self.review.lock().unwrap().clone()])
        }
        async fn upsert_management_review(
            &self,
            _ctx: &TenantContext,
            _year: i16,
            _inputs: &serde_json::Value,
        ) -> PortResult<ManagementReview> {
            Ok(self.review.lock().unwrap().clone())
        }
        async fn update_management_review(
            &self,
            _ctx: &TenantContext,
            _id: Uuid,
            input: &UpdateManagementReviewInput,
        ) -> PortResult<ManagementReview> {
            let mut r = self.review.lock().unwrap();
            r.decisions = input.decisions.clone();
            Ok(r.clone())
        }
        async fn approve_management_review(
            &self,
            ctx: &TenantContext,
            _id: Uuid,
        ) -> PortResult<ManagementReview> {
            let mut r = self.review.lock().unwrap();
            r.approved_by = Some(ctx.user_id);
            r.approved_at = Some(Utc::now());
            Ok(r.clone())
        }
        async fn list_audit_rooms(&self, _ctx: &TenantContext) -> PortResult<Vec<AuditRoom>> {
            Ok(vec![])
        }
        async fn create_audit_room(
            &self,
            _ctx: &TenantContext,
            _input: &CreateAuditRoomInput,
            _th: &str,
            _ph: &str,
        ) -> PortResult<AuditRoom> {
            Err(PortError::NotFound)
        }
        async fn revoke_audit_room(&self, _ctx: &TenantContext, _id: Uuid) -> PortResult<()> {
            Ok(())
        }
    }

    #[async_trait]
    impl CapaExtStore for FakeCapaRepo {
        async fn get_capa(&self, _ctx: &TenantContext, _id: Uuid) -> PortResult<NonConformity> {
            Ok(self.capa.lock().unwrap().clone())
        }
        async fn get_internal_audit(
            &self,
            _ctx: &TenantContext,
            _id: Uuid,
        ) -> PortResult<InternalAudit> {
            Err(PortError::NotFound)
        }
        async fn get_management_review(
            &self,
            _ctx: &TenantContext,
            _id: Uuid,
        ) -> PortResult<ManagementReview> {
            Ok(self.review.lock().unwrap().clone())
        }
        async fn aggregate_management_review_inputs(
            &self,
            _ctx: &TenantContext,
            _year: i16,
        ) -> PortResult<serde_json::Value> {
            Ok(json!({ "total_course_runs": 10 }))
        }
    }

    struct FakeAudit(Mutex<Vec<AuditEvent>>);
    #[async_trait]
    impl AuditEventStore for FakeAudit {
        async fn append(&self, event: &AuditEvent) -> PortResult<()> {
            self.0.lock().unwrap().push(event.clone());
            Ok(())
        }
        async fn list_recent(&self, _org: Uuid, _l: i32) -> PortResult<Vec<AuditEvent>> {
            Ok(vec![])
        }
        async fn list_by_clause(&self, _org: Uuid, _c: u8, _l: i32) -> PortResult<Vec<AuditEvent>> {
            Ok(vec![])
        }
    }

    struct FakeCache;
    #[async_trait]
    impl ReadinessCache for FakeCache {
        async fn get(&self, _org: Uuid, _y: i32) -> PortResult<Option<ReadinessReport>> {
            Ok(None)
        }
        async fn put(&self, _org: Uuid, _y: i32, _s: &ReadinessReport) -> PortResult<()> {
            Ok(())
        }
        async fn invalidate(&self, _org: Uuid, _y: i32) -> PortResult<()> {
            Ok(())
        }
    }

    fn make_service() -> (CapaService, Arc<FakeAudit>, Uuid, Uuid) {
        let capa_id = Uuid::new_v4();
        let review_id = Uuid::new_v4();
        let repo = Arc::new(FakeCapaRepo {
            capa: Mutex::new(NonConformity {
                id: capa_id,
                origin: "complaint".to_owned(),
                clause: 10,
                description: "Reclamo de prueba".to_owned(),
                course_run_id: None,
                root_cause: None,
                root_cause_5_whys: json!([]),
                corrective_action: None,
                action_plan_json: json!([]),
                owner_name: None,
                due_on: None,
                status: "in_progress".to_owned(),
                efficacy_check_due_at: None,
                efficacy_result: None,
                efficacy_verified_at: None,
                complainant_contact: None,
                resolved_at: None,
                created_at: Utc::now(),
            }),
            review: Mutex::new(ManagementReview {
                id: review_id,
                year: 2026,
                held_on: None,
                inputs: json!({}),
                decisions: json!([]),
                approved_by: None,
                approved_at: None,
                report_key: None,
            }),
        });
        let audit = Arc::new(FakeAudit(Mutex::new(vec![])));
        let svc = CapaService::new(repo.clone(), repo, audit.clone(), Arc::new(FakeCache));
        (svc, audit, capa_id, review_id)
    }

    #[tokio::test]
    async fn capa_enforces_30_to_60_day_window_and_closes_with_audit_event() {
        let (svc, audit, capa_id, _) = make_service();
        let ctx = TenantContext {
            organization_id: Uuid::new_v4(),
            user_id: Uuid::new_v4(),
            role: Role::QualityCoordinator,
        };
        let today = Utc::now().date_naive();

        // 10 days is rejected
        let err = svc
            .update_capa(
                &ctx,
                capa_id,
                UpdateCapaInput {
                    status: Some("pending_efficacy".to_owned()),
                    root_cause: None,
                    root_cause_5_whys: None,
                    corrective_action: None,
                    action_plan_json: None,
                    owner_name: None,
                    due_on: None,
                    efficacy_check_due_at: Some(today + Duration::days(10)),
                },
            )
            .await
            .unwrap_err();
        assert!(matches!(err, PortError::Validation(_)));

        // 45 days succeeds
        let updated = svc
            .update_capa(
                &ctx,
                capa_id,
                UpdateCapaInput {
                    status: Some("pending_efficacy".to_owned()),
                    root_cause: None,
                    root_cause_5_whys: None,
                    corrective_action: None,
                    action_plan_json: None,
                    owner_name: None,
                    due_on: None,
                    efficacy_check_due_at: Some(today + Duration::days(45)),
                },
            )
            .await
            .unwrap();
        assert_eq!(updated.status, "pending_efficacy");

        // Empty efficacy result rejected
        let err = svc
            .verify_capa_efficacy(&ctx, capa_id, "   ".to_owned())
            .await
            .unwrap_err();
        assert!(matches!(err, PortError::Validation(_)));

        // Non-empty efficacy result closes CAPA and writes audit event
        let closed = svc
            .verify_capa_efficacy(&ctx, capa_id, "Sin recurrencia en 45 días".to_owned())
            .await
            .unwrap();
        assert_eq!(closed.status, "closed");
        assert_eq!(audit.0.lock().unwrap()[0].action, "capa_efficacy_verified");
    }

    #[tokio::test]
    async fn management_review_approve_requires_owner_or_admin_and_locks_edits() {
        let (svc, audit, _, review_id) = make_service();
        let coord_ctx = TenantContext {
            organization_id: Uuid::new_v4(),
            user_id: Uuid::new_v4(),
            role: Role::QualityCoordinator,
        };
        let owner_ctx = TenantContext {
            organization_id: coord_ctx.organization_id,
            user_id: Uuid::new_v4(),
            role: Role::Owner,
        };

        // Coordinator cannot approve
        let err = svc
            .approve_management_review(&coord_ctx, review_id)
            .await
            .unwrap_err();
        assert!(matches!(err, PortError::Forbidden));

        // Owner approves and locks
        let approved = svc
            .approve_management_review(&owner_ctx, review_id)
            .await
            .unwrap();
        assert!(approved.approved_at.is_some());
        assert_eq!(
            audit.0.lock().unwrap()[0].action,
            "management_review_approved"
        );

        // Editing after approval returns Conflict
        let err = svc
            .update_management_review(
                &owner_ctx,
                review_id,
                UpdateManagementReviewInput {
                    held_on: None,
                    decisions: json!([]),
                },
            )
            .await
            .unwrap_err();
        assert!(matches!(err, PortError::Conflict(_)));
    }
}
