//! Application service for Module 3: Relator Competency Hub, Magic Upload & Critical Suppliers.

use std::sync::Arc;
use std::time::Duration as StdDuration;

use async_trait::async_trait;
use chrono::{DateTime, Datelike, Duration, NaiveDate, Utc};
use rand::RngCore;
use serde::Serialize;
use serde_json::json;
use uuid::Uuid;

use crate::adapters::dynamodb::hash_token;
use crate::application::{sanitize_filename, AuditTrailService, PresignedUpload};
use crate::domain::audit::AuditEvent;
use crate::domain::entities::{
    CreateEvaluationInput, CreateRelatorInput, CreateSupplierInput, Evaluation, Relator,
    RelatorPublicPortalInfo, RelatorUploadLink, Supplier, TokenKind, TokenRecord,
    UpdateRelatorInput, UpdateSupplierInput,
};
use crate::domain::rut::Rut;
use crate::domain::tenant::TenantContext;
use crate::ports::{
    EvidenceStorage, PortError, PortResult, ReadinessCache, RelatorSupplierRepository, TokenStore,
};

const PRESIGN_TTL: StdDuration = StdDuration::from_secs(300);

/// Auxiliary queries for relator survey averages & public magic-link uploads.
#[async_trait]
pub trait RelatorExtras: Send + Sync {
    async fn computed_survey_avg(
        &self,
        ctx: &TenantContext,
        relator_id: Uuid,
        year: i32,
    ) -> PortResult<Option<f64>>;
    async fn get_public_relator_portal(
        &self,
        organization_id: Uuid,
        relator_id: Uuid,
    ) -> PortResult<RelatorPublicPortalInfo>;
    async fn complete_public_relator_upload(
        &self,
        organization_id: Uuid,
        relator_id: Uuid,
        input: &UpdateRelatorInput,
    ) -> PortResult<Relator>;
}

#[derive(Debug, Clone, Serialize)]
pub struct RelatorDetail {
    #[serde(flatten)]
    pub relator: Relator,
    pub computed_survey_avg: Option<f64>,
}

#[derive(Debug, Clone, Serialize)]
pub struct RelatorEvaluationsResponse {
    pub evaluations: Vec<Evaluation>,
    pub computed_survey_avg: Option<f64>,
}

/// Deterministic NCh 2728 Clause 7 relator status calculation.
pub fn compute_relator_status(
    cv_key: Option<&str>,
    degrees_key: Option<&str>,
    contract_key: Option<&str>,
    last_evaluated_at: Option<DateTime<Utc>>,
) -> &'static str {
    if cv_key.is_none() || degrees_key.is_none() || contract_key.is_none() {
        return "docs_pendientes";
    }
    let cutoff = Utc::now() - Duration::days(365);
    if last_evaluated_at.is_some_and(|dt| dt >= cutoff) {
        "habilitado"
    } else {
        "evaluacion_vencida"
    }
}

/// Renewal badge for critical suppliers: `vigente`, `por_vencer` (<= 30d), or `vencida`.
pub fn compute_renewal_status(
    next_evaluation_on: Option<NaiveDate>,
    last_evaluated_at: Option<DateTime<Utc>>,
) -> &'static str {
    let today = Utc::now().date_naive();
    let Some(next) = next_evaluation_on else {
        return if last_evaluated_at.is_some() {
            "vigente"
        } else {
            "vencida"
        };
    };
    if next < today {
        "vencida"
    } else if next <= today + Duration::days(30) {
        "por_vencer"
    } else {
        "vigente"
    }
}

fn generate_random_token() -> String {
    let mut bytes = [0u8; 32];
    rand::thread_rng().fill_bytes(&mut bytes);
    hex::encode(bytes)
}

pub struct RelatorSupplierService {
    repo: Arc<dyn RelatorSupplierRepository>,
    extras: Arc<dyn RelatorExtras>,
    tokens: Arc<dyn TokenStore>,
    evidence: Arc<dyn EvidenceStorage>,
    audit: Arc<AuditTrailService>,
    readiness_cache: Arc<dyn ReadinessCache>,
}

impl RelatorSupplierService {
    pub fn new(
        repo: Arc<dyn RelatorSupplierRepository>,
        extras: Arc<dyn RelatorExtras>,
        tokens: Arc<dyn TokenStore>,
        evidence: Arc<dyn EvidenceStorage>,
        audit: Arc<AuditTrailService>,
        readiness_cache: Arc<dyn ReadinessCache>,
    ) -> Self {
        Self {
            repo,
            extras,
            tokens,
            evidence,
            audit,
            readiness_cache,
        }
    }

    async fn invalidate_readiness(&self, organization_id: Uuid) {
        let year = Utc::now().year();
        let _ = self.readiness_cache.invalidate(organization_id, year).await;
    }

    async fn resolve_relator_token(&self, raw_token: &str) -> PortResult<(Uuid, Uuid)> {
        let hash = hash_token(raw_token);
        let record = self
            .tokens
            .get(&hash)
            .await?
            .ok_or(PortError::TokenExpired)?;
        if record.kind != TokenKind::RelatorUpload {
            return Err(PortError::NotFound);
        }
        let relator_id = Uuid::parse_str(&record.subject_id).map_err(|_| PortError::NotFound)?;
        Ok((record.organization_id, relator_id))
    }

    pub async fn list_relators(&self, ctx: &TenantContext) -> PortResult<Vec<Relator>> {
        self.repo.list_relators(ctx).await
    }

    pub async fn get_relator_detail(
        &self,
        ctx: &TenantContext,
        relator_id: Uuid,
    ) -> PortResult<RelatorDetail> {
        let relator = self.repo.get_relator(ctx, relator_id).await?;
        let year = Utc::now().year();
        let computed_survey_avg = self
            .extras
            .computed_survey_avg(ctx, relator_id, year)
            .await?;
        Ok(RelatorDetail {
            relator,
            computed_survey_avg,
        })
    }

    pub async fn create_relator(
        &self,
        ctx: &TenantContext,
        input: CreateRelatorInput,
    ) -> PortResult<Relator> {
        if !ctx.can_write() {
            return Err(PortError::Forbidden);
        }
        let parsed = Rut::parse(&input.rut)
            .map_err(|_| PortError::Validation("El RUT del relator no es válido.".to_owned()))?;
        let full_name = input.full_name.trim().to_owned();
        if full_name.is_empty() {
            return Err(PortError::Validation("full_name requerido".to_owned()));
        }
        let relator = self
            .repo
            .create_relator(
                ctx,
                &CreateRelatorInput {
                    rut: parsed.formatted(),
                    full_name,
                    ..input
                },
            )
            .await?;
        self.invalidate_readiness(ctx.organization_id).await;
        Ok(relator)
    }

    pub async fn update_relator(
        &self,
        ctx: &TenantContext,
        relator_id: Uuid,
        input: UpdateRelatorInput,
    ) -> PortResult<Relator> {
        if !ctx.can_write() {
            return Err(PortError::Forbidden);
        }
        let relator = self.repo.update_relator(ctx, relator_id, &input).await?;
        self.invalidate_readiness(ctx.organization_id).await;
        Ok(relator)
    }

    pub async fn create_upload_link(
        &self,
        ctx: &TenantContext,
        relator_id: Uuid,
    ) -> PortResult<RelatorUploadLink> {
        if !ctx.can_write() {
            return Err(PortError::Forbidden);
        }
        // Verify relator exists in this tenant.
        self.repo.get_relator(ctx, relator_id).await?;

        let raw_token = generate_random_token();
        let token_hash = hash_token(&raw_token);
        let expires_at = Utc::now() + Duration::days(7);
        self.tokens
            .put(
                &token_hash,
                &TokenRecord {
                    kind: TokenKind::RelatorUpload,
                    organization_id: ctx.organization_id,
                    subject_id: relator_id.to_string(),
                    pin_hash: None,
                    expires_at: Some(expires_at),
                },
            )
            .await?;

        Ok(RelatorUploadLink {
            upload_url: format!("/relator-upload/{raw_token}"),
            expires_at,
        })
    }

    pub async fn list_relator_evaluations(
        &self,
        ctx: &TenantContext,
        relator_id: Uuid,
    ) -> PortResult<RelatorEvaluationsResponse> {
        let evaluations = self
            .repo
            .list_evaluations(ctx, "relator", relator_id)
            .await?;
        let year = Utc::now().year();
        let computed_survey_avg = self
            .extras
            .computed_survey_avg(ctx, relator_id, year)
            .await?;
        Ok(RelatorEvaluationsResponse {
            evaluations,
            computed_survey_avg,
        })
    }

    pub async fn create_relator_evaluation(
        &self,
        ctx: &TenantContext,
        relator_id: Uuid,
        input: CreateEvaluationInput,
    ) -> PortResult<Evaluation> {
        if !(1.0..=5.0).contains(&input.coordinator_score) {
            return Err(PortError::Validation(
                "coordinator_score debe estar entre 1.0 y 5.0".to_owned(),
            ));
        }
        let eval = self
            .repo
            .create_evaluation(ctx, "relator", relator_id, &input)
            .await?;
        self.audit
            .record(AuditEvent::new(
                ctx.organization_id,
                7,
                "relator_evaluated",
                Some(ctx.user_id),
                "relator",
                &relator_id.to_string(),
                json!({
                    "period_year": eval.period_year,
                    "coordinator_score": eval.coordinator_score,
                    "survey_avg": eval.survey_avg,
                }),
            ))
            .await?;
        self.invalidate_readiness(ctx.organization_id).await;
        Ok(eval)
    }

    pub async fn get_public_portal(&self, raw_token: &str) -> PortResult<RelatorPublicPortalInfo> {
        let (org_id, relator_id) = self.resolve_relator_token(raw_token).await?;
        self.extras
            .get_public_relator_portal(org_id, relator_id)
            .await
    }

    pub async fn presign_public_upload(
        &self,
        raw_token: &str,
        doc_type: &str,
        filename: &str,
        content_type: &str,
    ) -> PortResult<PresignedUpload> {
        let (org_id, relator_id) = self.resolve_relator_token(raw_token).await?;
        if !matches!(doc_type, "cv" | "degrees" | "contract" | "reuf") {
            return Err(PortError::Validation(
                "doc_type debe ser cv, degrees, contract o reuf".to_owned(),
            ));
        }
        if !matches!(content_type, "application/pdf" | "image/png" | "image/jpeg") {
            return Err(PortError::Validation(
                "Tipo de archivo permitido: PDF, PNG o JPG".to_owned(),
            ));
        }
        let key = format!(
            "orgs/{org_id}/relators/{relator_id}/{doc_type}-{}",
            sanitize_filename(filename)
        );
        let url = self
            .evidence
            .presign_put(org_id, &key, content_type, PRESIGN_TTL)
            .await?;
        Ok(PresignedUpload {
            key,
            url,
            expires_in_seconds: PRESIGN_TTL.as_secs(),
        })
    }

    pub async fn complete_public_upload(
        &self,
        raw_token: &str,
        input: UpdateRelatorInput,
    ) -> PortResult<Relator> {
        let (org_id, relator_id) = self.resolve_relator_token(raw_token).await?;
        let relator = self
            .extras
            .complete_public_relator_upload(org_id, relator_id, &input)
            .await?;
        self.audit
            .record(AuditEvent::new(
                org_id,
                7,
                "relator_self_uploaded",
                None,
                "relator",
                &relator_id.to_string(),
                json!({ "status": relator.status }),
            ))
            .await?;
        self.invalidate_readiness(org_id).await;
        Ok(relator)
    }

    pub async fn list_suppliers(&self, ctx: &TenantContext) -> PortResult<Vec<Supplier>> {
        self.repo.list_suppliers(ctx).await
    }

    pub async fn create_supplier(
        &self,
        ctx: &TenantContext,
        input: CreateSupplierInput,
    ) -> PortResult<Supplier> {
        if !ctx.can_write() {
            return Err(PortError::Forbidden);
        }
        let parsed = Rut::parse(&input.rut)
            .map_err(|_| PortError::Validation("El RUT del proveedor no es válido.".to_owned()))?;
        let name = input.name.trim().to_owned();
        if name.is_empty() {
            return Err(PortError::Validation("name requerido".to_owned()));
        }
        let supplier = self
            .repo
            .create_supplier(
                ctx,
                &CreateSupplierInput {
                    rut: parsed.formatted(),
                    name,
                    ..input
                },
            )
            .await?;
        self.invalidate_readiness(ctx.organization_id).await;
        Ok(supplier)
    }

    pub async fn update_supplier(
        &self,
        ctx: &TenantContext,
        supplier_id: Uuid,
        input: UpdateSupplierInput,
    ) -> PortResult<Supplier> {
        if !ctx.can_write() {
            return Err(PortError::Forbidden);
        }
        let supplier = self.repo.update_supplier(ctx, supplier_id, &input).await?;
        self.invalidate_readiness(ctx.organization_id).await;
        Ok(supplier)
    }

    pub async fn list_supplier_evaluations(
        &self,
        ctx: &TenantContext,
        supplier_id: Uuid,
    ) -> PortResult<Vec<Evaluation>> {
        self.repo
            .list_evaluations(ctx, "supplier", supplier_id)
            .await
    }

    pub async fn create_supplier_evaluation(
        &self,
        ctx: &TenantContext,
        supplier_id: Uuid,
        input: CreateEvaluationInput,
    ) -> PortResult<Evaluation> {
        if !(1.0..=5.0).contains(&input.coordinator_score) {
            return Err(PortError::Validation(
                "coordinator_score debe estar entre 1.0 y 5.0".to_owned(),
            ));
        }
        let eval = self
            .repo
            .create_evaluation(ctx, "supplier", supplier_id, &input)
            .await?;
        self.audit
            .record(AuditEvent::new(
                ctx.organization_id,
                7,
                "supplier_evaluated",
                Some(ctx.user_id),
                "supplier",
                &supplier_id.to_string(),
                json!({
                    "period_year": eval.period_year,
                    "coordinator_score": eval.coordinator_score,
                }),
            ))
            .await?;
        self.invalidate_readiness(ctx.organization_id).await;
        Ok(eval)
    }
}

#[cfg(test)]
mod tests {
    use std::collections::HashMap;
    use std::sync::Mutex;

    use super::*;
    use crate::domain::entities::ReadinessReport;
    use crate::domain::tenant::Role;
    use crate::ports::AuditEventStore;

    struct FakeAudit(Mutex<Vec<AuditEvent>>);
    #[async_trait]
    impl AuditEventStore for FakeAudit {
        async fn append(&self, e: &AuditEvent) -> PortResult<()> {
            self.0.lock().unwrap().push(e.clone());
            Ok(())
        }
        async fn list_recent(&self, _: Uuid, _: i32) -> PortResult<Vec<AuditEvent>> {
            Ok(vec![])
        }
        async fn list_by_clause(&self, _: Uuid, _: u8, _: i32) -> PortResult<Vec<AuditEvent>> {
            Ok(vec![])
        }
    }

    struct FakeCache;
    #[async_trait]
    impl ReadinessCache for FakeCache {
        async fn get(&self, _: Uuid, _: i32) -> PortResult<Option<ReadinessReport>> {
            Ok(None)
        }
        async fn put(&self, _: Uuid, _: i32, _: &ReadinessReport) -> PortResult<()> {
            Ok(())
        }
        async fn invalidate(&self, _: Uuid, _: i32) -> PortResult<()> {
            Ok(())
        }
    }

    struct FakeTokens(Mutex<HashMap<String, TokenRecord>>);
    #[async_trait]
    impl TokenStore for FakeTokens {
        async fn put(&self, h: &str, r: &TokenRecord) -> PortResult<()> {
            self.0.lock().unwrap().insert(h.to_owned(), r.clone());
            Ok(())
        }
        async fn get(&self, h: &str) -> PortResult<Option<TokenRecord>> {
            Ok(self.0.lock().unwrap().get(h).cloned())
        }
    }

    struct FakeEvidence;
    #[async_trait]
    impl EvidenceStorage for FakeEvidence {
        async fn presign_put(
            &self,
            _: Uuid,
            k: &str,
            _: &str,
            _: StdDuration,
        ) -> PortResult<String> {
            Ok(format!("https://s3.local/{k}"))
        }
        async fn presign_get(&self, _: Uuid, k: &str, _: StdDuration) -> PortResult<String> {
            Ok(format!("https://s3.local/{k}"))
        }
    }

    struct FakeRelatorStore {
        relator: Mutex<Relator>,
    }

    #[async_trait]
    impl RelatorSupplierRepository for FakeRelatorStore {
        async fn list_relators(&self, _: &TenantContext) -> PortResult<Vec<Relator>> {
            Ok(vec![self.relator.lock().unwrap().clone()])
        }
        async fn get_relator(&self, _: &TenantContext, _: Uuid) -> PortResult<Relator> {
            Ok(self.relator.lock().unwrap().clone())
        }
        async fn create_relator(
            &self,
            _: &TenantContext,
            _: &CreateRelatorInput,
        ) -> PortResult<Relator> {
            Ok(self.relator.lock().unwrap().clone())
        }
        async fn update_relator(
            &self,
            _: &TenantContext,
            _: Uuid,
            _: &UpdateRelatorInput,
        ) -> PortResult<Relator> {
            Ok(self.relator.lock().unwrap().clone())
        }
        async fn list_evaluations(
            &self,
            _: &TenantContext,
            _: &str,
            _: Uuid,
        ) -> PortResult<Vec<Evaluation>> {
            Ok(vec![])
        }
        async fn create_evaluation(
            &self,
            ctx: &TenantContext,
            stype: &str,
            sid: Uuid,
            input: &CreateEvaluationInput,
        ) -> PortResult<Evaluation> {
            let mut r = self.relator.lock().unwrap();
            r.last_evaluated_at = Some(Utc::now());
            r.status = compute_relator_status(
                r.cv_key.as_deref(),
                r.degrees_key.as_deref(),
                r.contract_key.as_deref(),
                r.last_evaluated_at,
            )
            .to_owned();
            Ok(Evaluation {
                id: Uuid::new_v4(),
                subject_type: stype.to_owned(),
                subject_id: sid,
                period_year: input.period_year,
                survey_avg: Some(4.8),
                coordinator_score: input.coordinator_score,
                form_json: json!({}),
                notes: input.notes.clone(),
                evaluated_by: Some(ctx.user_id),
                evaluated_at: Utc::now(),
            })
        }
        async fn list_suppliers(&self, _: &TenantContext) -> PortResult<Vec<Supplier>> {
            Ok(vec![])
        }
        async fn create_supplier(
            &self,
            _: &TenantContext,
            _: &CreateSupplierInput,
        ) -> PortResult<Supplier> {
            Err(PortError::NotFound)
        }
        async fn update_supplier(
            &self,
            _: &TenantContext,
            _: Uuid,
            _: &UpdateSupplierInput,
        ) -> PortResult<Supplier> {
            Err(PortError::NotFound)
        }
    }

    #[async_trait]
    impl RelatorExtras for FakeRelatorStore {
        async fn computed_survey_avg(
            &self,
            _: &TenantContext,
            _: Uuid,
            _: i32,
        ) -> PortResult<Option<f64>> {
            Ok(Some(4.8))
        }
        async fn get_public_relator_portal(
            &self,
            _: Uuid,
            _: Uuid,
        ) -> PortResult<RelatorPublicPortalInfo> {
            let r = self.relator.lock().unwrap();
            Ok(RelatorPublicPortalInfo {
                otec_legal_name: "Demo OTEC".to_owned(),
                full_name: r.full_name.clone(),
                rut: r.rut.clone(),
                email: r.email.clone(),
                whatsapp_phone: r.whatsapp_phone.clone(),
                specialties: r.specialties.clone(),
                has_cv: r.cv_key.is_some(),
                has_degrees: r.degrees_key.is_some(),
                has_contract: r.contract_key.is_some(),
                has_reuf: r.reuf_key.is_some(),
            })
        }
        async fn complete_public_relator_upload(
            &self,
            _: Uuid,
            _: Uuid,
            input: &UpdateRelatorInput,
        ) -> PortResult<Relator> {
            let mut r = self.relator.lock().unwrap();
            if let Some(ref k) = input.cv_key {
                r.cv_key = Some(k.clone());
            }
            if let Some(ref k) = input.degrees_key {
                r.degrees_key = Some(k.clone());
            }
            if let Some(ref k) = input.contract_key {
                r.contract_key = Some(k.clone());
            }
            r.status = compute_relator_status(
                r.cv_key.as_deref(),
                r.degrees_key.as_deref(),
                r.contract_key.as_deref(),
                r.last_evaluated_at,
            )
            .to_owned();
            Ok(r.clone())
        }
    }

    #[tokio::test]
    async fn magic_upload_and_evaluation_transitions_relator_to_habilitado() {
        let org_id = Uuid::new_v4();
        let relator_id = Uuid::new_v4();
        let store = Arc::new(FakeRelatorStore {
            relator: Mutex::new(Relator {
                id: relator_id,
                rut: "12.345.678-5".to_owned(),
                full_name: "Carlos Relator".to_owned(),
                email: None,
                whatsapp_phone: None,
                specialties: vec!["Excel".to_owned()],
                status: "docs_pendientes".to_owned(),
                cv_key: None,
                degrees_key: None,
                contract_key: None,
                reuf_key: None,
                last_evaluated_at: None,
            }),
        });
        let audit = Arc::new(FakeAudit(Mutex::new(vec![])));
        let svc = RelatorSupplierService::new(
            store.clone(),
            store.clone(),
            Arc::new(FakeTokens(Mutex::new(HashMap::new()))),
            Arc::new(FakeEvidence),
            Arc::new(AuditTrailService::new(audit.clone())),
            Arc::new(FakeCache),
        );
        let ctx = TenantContext {
            organization_id: org_id,
            user_id: Uuid::new_v4(),
            role: Role::QualityCoordinator,
        };

        let link = svc.create_upload_link(&ctx, relator_id).await.unwrap();
        let raw_token = link.upload_url.strip_prefix("/relator-upload/").unwrap();

        let uploaded = svc
            .complete_public_upload(
                raw_token,
                UpdateRelatorInput {
                    full_name: None,
                    email: None,
                    whatsapp_phone: None,
                    specialties: None,
                    cv_key: Some("orgs/x/relators/y/cv-a.pdf".to_owned()),
                    degrees_key: Some("orgs/x/relators/y/degrees-b.pdf".to_owned()),
                    contract_key: Some("orgs/x/relators/y/contract-c.pdf".to_owned()),
                    reuf_key: None,
                },
            )
            .await
            .unwrap();
        assert_eq!(uploaded.status, "evaluacion_vencida");

        svc.create_relator_evaluation(
            &ctx,
            relator_id,
            CreateEvaluationInput {
                period_year: 2026,
                coordinator_score: 4.5,
                form_json: None,
                notes: Some("Excelente".to_owned()),
            },
        )
        .await
        .unwrap();

        let final_rel = store.relator.lock().unwrap().clone();
        assert_eq!(final_rel.status, "habilitado");
        assert_eq!(audit.0.lock().unwrap().len(), 2);
    }

    #[test]
    fn renewal_status_badges() {
        let today = Utc::now().date_naive();
        assert_eq!(
            compute_renewal_status(Some(today - Duration::days(1)), None),
            "vencida"
        );
        assert_eq!(
            compute_renewal_status(Some(today + Duration::days(15)), None),
            "por_vencer"
        );
        assert_eq!(
            compute_renewal_status(Some(today + Duration::days(60)), None),
            "vigente"
        );
    }
}
