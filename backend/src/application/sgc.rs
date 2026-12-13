//! Application service for Module 1: Onboarding, Modality-Smart SGC & Lista Maestra.

use std::sync::Arc;

use chrono::{Datelike, Utc};
use serde_json::json;
use uuid::Uuid;

use crate::application::AuditTrailService;
use crate::domain::audit::AuditEvent;
use crate::domain::entities::{
    CompleteOnboardingInput, CreateSgcDocumentInput, OnboardingResult, OrganizationProfile,
    SgcDocument, UpdateOrganizationInput, UpdateSgcDocumentInput,
};
use crate::domain::nch2728::Modality;
use crate::domain::tenant::TenantContext;
use crate::ports::{PortError, PortResult, ReadinessCache, SgcRepository};

pub struct SgcService {
    repo: Arc<dyn SgcRepository>,
    audit: Arc<AuditTrailService>,
    readiness_cache: Arc<dyn ReadinessCache>,
}

fn validate_modalities(modalities: &[String]) -> PortResult<()> {
    if modalities.is_empty() {
        return Err(PortError::Validation(
            "Debe seleccionar al menos una modalidad.".to_owned(),
        ));
    }
    for m in modalities {
        if Modality::parse(m).is_none() {
            return Err(PortError::Validation(format!("Modalidad inválida: {m}")));
        }
    }
    Ok(())
}

impl SgcService {
    pub fn new(
        repo: Arc<dyn SgcRepository>,
        audit: Arc<AuditTrailService>,
        readiness_cache: Arc<dyn ReadinessCache>,
    ) -> Self {
        Self {
            repo,
            audit,
            readiness_cache,
        }
    }

    async fn invalidate_readiness(&self, organization_id: Uuid) {
        let year = Utc::now().year();
        let _ = self.readiness_cache.invalidate(organization_id, year).await;
    }

    pub async fn get_current_organization(
        &self,
        ctx: &TenantContext,
    ) -> PortResult<OrganizationProfile> {
        self.repo.get_current_organization(ctx).await
    }

    pub async fn update_organization(
        &self,
        ctx: &TenantContext,
        input: UpdateOrganizationInput,
    ) -> PortResult<OrganizationProfile> {
        if !ctx.can_manage_organization() {
            return Err(PortError::Forbidden);
        }
        if let Some(ref mods) = input.modalities {
            validate_modalities(mods)?;
        }
        let org = self.repo.update_organization(ctx, &input).await?;
        self.invalidate_readiness(ctx.organization_id).await;
        Ok(org)
    }

    pub async fn complete_onboarding(
        &self,
        ctx: &TenantContext,
        input: CompleteOnboardingInput,
    ) -> PortResult<OnboardingResult> {
        if !ctx.can_manage_organization() {
            return Err(PortError::Forbidden);
        }
        if input.brand_name.trim().is_empty() {
            return Err(PortError::Validation("brand_name requerido".to_owned()));
        }
        if input.director_name.trim().is_empty() {
            return Err(PortError::Validation("director_name requerido".to_owned()));
        }
        validate_modalities(&input.modalities)?;

        let (organization, generated_documents, seeded_objectives) =
            self.repo.complete_onboarding(ctx, &input).await?;

        self.audit
            .record(AuditEvent::new(
                ctx.organization_id,
                4,
                "onboarding_completed",
                Some(ctx.user_id),
                "organization",
                &organization.id.to_string(),
                json!({
                    "modalities": organization.modalities,
                    "generated_documents": generated_documents,
                    "seeded_objectives": seeded_objectives,
                }),
            ))
            .await?;
        self.invalidate_readiness(ctx.organization_id).await;

        Ok(OnboardingResult {
            organization,
            generated_documents,
            seeded_objectives,
        })
    }

    pub async fn list_documents(
        &self,
        ctx: &TenantContext,
        clause: Option<i16>,
        status: Option<&str>,
        latest_only: bool,
    ) -> PortResult<Vec<SgcDocument>> {
        if let Some(c) = clause {
            if !(4..=10).contains(&c) {
                return Err(PortError::Validation(
                    "La cláusula NCh 2728 debe estar entre 4 y 10.".to_owned(),
                ));
            }
        }
        self.repo
            .list_documents(ctx, clause, status, latest_only)
            .await
    }

    pub async fn create_document(
        &self,
        ctx: &TenantContext,
        input: CreateSgcDocumentInput,
    ) -> PortResult<SgcDocument> {
        let code = input.code.trim().to_uppercase();
        let title = input.title.trim().to_owned();
        if code.is_empty() || code.len() > 32 {
            return Err(PortError::Validation("code inválido".to_owned()));
        }
        if title.is_empty() || title.len() > 200 {
            return Err(PortError::Validation("title inválido".to_owned()));
        }
        if !(4..=10).contains(&input.clause) {
            return Err(PortError::Validation(
                "La cláusula NCh 2728 debe estar entre 4 y 10.".to_owned(),
            ));
        }
        let doc = self
            .repo
            .create_document(
                ctx,
                &CreateSgcDocumentInput {
                    code,
                    title,
                    ..input
                },
            )
            .await?;
        self.invalidate_readiness(ctx.organization_id).await;
        Ok(doc)
    }

    pub async fn update_document(
        &self,
        ctx: &TenantContext,
        doc_id: Uuid,
        input: UpdateSgcDocumentInput,
    ) -> PortResult<SgcDocument> {
        let doc = self.repo.update_document(ctx, doc_id, &input).await?;
        self.invalidate_readiness(ctx.organization_id).await;
        Ok(doc)
    }

    pub async fn approve_document(
        &self,
        ctx: &TenantContext,
        doc_id: Uuid,
    ) -> PortResult<SgcDocument> {
        if !ctx.can_approve_quality() {
            return Err(PortError::Forbidden);
        }
        let doc = self.repo.approve_document(ctx, doc_id).await?;
        self.audit
            .record(AuditEvent::new(
                ctx.organization_id,
                u8::try_from(doc.clause).unwrap_or(7),
                "sgc_document_approved",
                Some(ctx.user_id),
                "sgc_document",
                &doc.id.to_string(),
                json!({ "code": doc.code, "version": doc.version }),
            ))
            .await?;
        self.invalidate_readiness(ctx.organization_id).await;
        Ok(doc)
    }

    pub async fn new_document_version(
        &self,
        ctx: &TenantContext,
        doc_id: Uuid,
        input: UpdateSgcDocumentInput,
    ) -> PortResult<SgcDocument> {
        let doc = self.repo.new_document_version(ctx, doc_id, &input).await?;
        self.audit
            .record(AuditEvent::new(
                ctx.organization_id,
                u8::try_from(doc.clause).unwrap_or(7),
                "sgc_document_version_created",
                Some(ctx.user_id),
                "sgc_document",
                &doc.id.to_string(),
                json!({ "code": doc.code, "version": doc.version }),
            ))
            .await?;
        self.invalidate_readiness(ctx.organization_id).await;
        Ok(doc)
    }
}

#[cfg(test)]
mod tests {
    use std::sync::Mutex;

    use async_trait::async_trait;

    use super::*;
    use crate::domain::entities::ReadinessReport;
    use crate::domain::templates::{default_quality_objectives, generate_starter_sgc_documents};
    use crate::domain::tenant::Role;
    use crate::ports::AuditEventStore;

    struct FakeAuditStore(Mutex<Vec<AuditEvent>>);

    #[async_trait]
    impl AuditEventStore for FakeAuditStore {
        async fn append(&self, event: &AuditEvent) -> PortResult<()> {
            self.0.lock().unwrap().push(event.clone());
            Ok(())
        }
        async fn list_recent(&self, _: Uuid, _: i32) -> PortResult<Vec<AuditEvent>> {
            Ok(self.0.lock().unwrap().clone())
        }
        async fn list_by_clause(&self, _: Uuid, _: u8, _: i32) -> PortResult<Vec<AuditEvent>> {
            Ok(vec![])
        }
    }

    struct FakeReadinessCache(Mutex<usize>);

    #[async_trait]
    impl ReadinessCache for FakeReadinessCache {
        async fn get(&self, _: Uuid, _: i32) -> PortResult<Option<ReadinessReport>> {
            Ok(None)
        }
        async fn put(&self, _: Uuid, _: i32, _: &ReadinessReport) -> PortResult<()> {
            Ok(())
        }
        async fn invalidate(&self, _: Uuid, _: i32) -> PortResult<()> {
            *self.0.lock().unwrap() += 1;
            Ok(())
        }
    }

    struct FakeSgcRepo {
        org: Mutex<OrganizationProfile>,
        docs: Mutex<Vec<SgcDocument>>,
    }

    impl FakeSgcRepo {
        fn new(org_id: Uuid) -> Self {
            Self {
                org: Mutex::new(OrganizationProfile {
                    id: org_id,
                    slug: "otec-demo".to_owned(),
                    legal_name: "Capacitación Demo SpA".to_owned(),
                    brand_name: None,
                    rut: "76.123.456-K".to_owned(),
                    sence_code: Some("12345".to_owned()),
                    director_name: None,
                    logo_key: None,
                    director_signature_key: None,
                    modalities: vec![],
                    team_size: None,
                    uses_franquicia_tributaria: true,
                    certifying_body: None,
                    next_audit_date: None,
                    onboarding_completed_at: None,
                    plan: "trial".to_owned(),
                }),
                docs: Mutex::new(vec![]),
            }
        }
    }

    #[async_trait]
    impl SgcRepository for FakeSgcRepo {
        async fn get_current_organization(
            &self,
            _: &TenantContext,
        ) -> PortResult<OrganizationProfile> {
            Ok(self.org.lock().unwrap().clone())
        }

        async fn update_organization(
            &self,
            _: &TenantContext,
            input: &UpdateOrganizationInput,
        ) -> PortResult<OrganizationProfile> {
            let mut org = self.org.lock().unwrap();
            if let Some(ref b) = input.brand_name {
                org.brand_name = Some(b.clone());
            }
            Ok(org.clone())
        }

        async fn complete_onboarding(
            &self,
            _: &TenantContext,
            input: &CompleteOnboardingInput,
        ) -> PortResult<(OrganizationProfile, usize, usize)> {
            let mut org = self.org.lock().unwrap();
            org.brand_name = Some(input.brand_name.clone());
            org.director_name = Some(input.director_name.clone());
            org.modalities = input.modalities.clone();
            org.onboarding_completed_at = Some(Utc::now());
            let starters = generate_starter_sgc_documents(
                &org.legal_name,
                &input.modalities,
                input.uses_franquicia_tributaria,
            );
            let mut docs = self.docs.lock().unwrap();
            let count = starters.len();
            for s in starters {
                docs.push(SgcDocument {
                    id: Uuid::new_v4(),
                    code: s.code.to_owned(),
                    title: s.title.to_owned(),
                    version: 1,
                    clause: s.clause,
                    status: "draft".to_owned(),
                    content_md: Some(s.content_md),
                    storage_key: None,
                    approved_by: None,
                    approved_at: None,
                    updated_at: Utc::now(),
                });
            }
            let objs = default_quality_objectives(2026).len();
            Ok((org.clone(), count, objs))
        }

        async fn list_documents(
            &self,
            _: &TenantContext,
            _: Option<i16>,
            _: Option<&str>,
            _: bool,
        ) -> PortResult<Vec<SgcDocument>> {
            Ok(self.docs.lock().unwrap().clone())
        }

        async fn create_document(
            &self,
            _: &TenantContext,
            input: &CreateSgcDocumentInput,
        ) -> PortResult<SgcDocument> {
            let doc = SgcDocument {
                id: Uuid::new_v4(),
                code: input.code.clone(),
                title: input.title.clone(),
                version: 1,
                clause: input.clause,
                status: "draft".to_owned(),
                content_md: input.content_md.clone(),
                storage_key: input.storage_key.clone(),
                approved_by: None,
                approved_at: None,
                updated_at: Utc::now(),
            };
            self.docs.lock().unwrap().push(doc.clone());
            Ok(doc)
        }

        async fn update_document(
            &self,
            _: &TenantContext,
            doc_id: Uuid,
            input: &UpdateSgcDocumentInput,
        ) -> PortResult<SgcDocument> {
            let mut docs = self.docs.lock().unwrap();
            let doc = docs
                .iter_mut()
                .find(|d| d.id == doc_id)
                .ok_or(PortError::NotFound)?;
            if doc.status != "draft" {
                return Err(PortError::Conflict("immutable".to_owned()));
            }
            if let Some(ref t) = input.title {
                doc.title = t.clone();
            }
            Ok(doc.clone())
        }

        async fn approve_document(
            &self,
            ctx: &TenantContext,
            doc_id: Uuid,
        ) -> PortResult<SgcDocument> {
            let mut docs = self.docs.lock().unwrap();
            let target_code = docs
                .iter()
                .find(|d| d.id == doc_id)
                .ok_or(PortError::NotFound)?
                .code
                .clone();
            for d in docs.iter_mut() {
                if d.code == target_code && d.status == "approved" && d.id != doc_id {
                    d.status = "obsolete".to_owned();
                }
            }
            let doc = docs
                .iter_mut()
                .find(|d| d.id == doc_id)
                .ok_or(PortError::NotFound)?;
            if doc.status != "draft" {
                return Err(PortError::Conflict("not draft".to_owned()));
            }
            doc.status = "approved".to_owned();
            doc.approved_by = Some(ctx.user_id);
            doc.approved_at = Some(Utc::now());
            Ok(doc.clone())
        }

        async fn new_document_version(
            &self,
            _: &TenantContext,
            doc_id: Uuid,
            input: &UpdateSgcDocumentInput,
        ) -> PortResult<SgcDocument> {
            let mut docs = self.docs.lock().unwrap();
            let base = docs
                .iter()
                .find(|d| d.id == doc_id)
                .ok_or(PortError::NotFound)?
                .clone();
            let max_v = docs
                .iter()
                .filter(|d| d.code == base.code)
                .map(|d| d.version)
                .max()
                .unwrap_or(0);
            let next = SgcDocument {
                id: Uuid::new_v4(),
                code: base.code,
                title: input.title.clone().unwrap_or(base.title),
                version: max_v + 1,
                clause: base.clause,
                status: "draft".to_owned(),
                content_md: input.content_md.clone().or(base.content_md),
                storage_key: input.storage_key.clone().or(base.storage_key),
                approved_by: None,
                approved_at: None,
                updated_at: Utc::now(),
            };
            docs.push(next.clone());
            Ok(next)
        }
    }

    fn ctx(org_id: Uuid, role: Role) -> TenantContext {
        TenantContext {
            organization_id: org_id,
            user_id: Uuid::new_v4(),
            role,
        }
    }

    #[tokio::test]
    async fn onboarding_enforces_rbac_and_generates_starter_kit() {
        let org_id = Uuid::new_v4();
        let repo = Arc::new(FakeSgcRepo::new(org_id));
        let audit_store = Arc::new(FakeAuditStore(Mutex::new(vec![])));
        let cache = Arc::new(FakeReadinessCache(Mutex::new(0)));
        let svc = SgcService::new(
            repo,
            Arc::new(AuditTrailService::new(audit_store.clone())),
            cache.clone(),
        );

        let input = CompleteOnboardingInput {
            brand_name: "Demo OTEC".to_owned(),
            director_name: "María Pérez".to_owned(),
            modalities: vec!["presencial".to_owned(), "elearning".to_owned()],
            team_size: "1-5".to_owned(),
            uses_franquicia_tributaria: true,
            certifying_body: "Bureau Veritas".to_owned(),
            next_audit_date: None,
            logo_key: None,
            director_signature_key: None,
        };

        let coord = ctx(org_id, Role::QualityCoordinator);
        assert!(matches!(
            svc.complete_onboarding(&coord, input.clone()).await,
            Err(PortError::Forbidden)
        ));

        let owner = ctx(org_id, Role::Owner);
        let res = svc.complete_onboarding(&owner, input).await.unwrap();
        assert_eq!(res.generated_documents, 7);
        assert_eq!(res.seeded_objectives, 5);
        assert_eq!(audit_store.0.lock().unwrap().len(), 1);
        assert_eq!(*cache.0.lock().unwrap(), 1);
    }

    #[tokio::test]
    async fn approve_v2_obsoletes_v1_and_blocks_editing_approved() {
        let org_id = Uuid::new_v4();
        let repo = Arc::new(FakeSgcRepo::new(org_id));
        let audit_store = Arc::new(FakeAuditStore(Mutex::new(vec![])));
        let cache = Arc::new(FakeReadinessCache(Mutex::new(0)));
        let svc = SgcService::new(
            repo.clone(),
            Arc::new(AuditTrailService::new(audit_store.clone())),
            cache,
        );
        let user = ctx(org_id, Role::QualityCoordinator);

        let v1 = svc
            .create_document(
                &user,
                CreateSgcDocumentInput {
                    code: "POL-01".to_owned(),
                    title: "Política de Calidad".to_owned(),
                    clause: 5,
                    content_md: Some("# v1".to_owned()),
                    storage_key: None,
                },
            )
            .await
            .unwrap();
        assert!(matches!(
            svc.approve_document(&ctx(org_id, Role::Consultant), v1.id)
                .await,
            Err(PortError::Forbidden)
        ));
        let v1_approved = svc.approve_document(&user, v1.id).await.unwrap();
        assert_eq!(v1_approved.status, "approved");

        assert!(matches!(
            svc.update_document(
                &user,
                v1.id,
                UpdateSgcDocumentInput {
                    title: Some("Editado".to_owned()),
                    content_md: None,
                    storage_key: None,
                },
            )
            .await,
            Err(PortError::Conflict(_))
        ));

        let v2 = svc
            .new_document_version(
                &user,
                v1.id,
                UpdateSgcDocumentInput {
                    title: None,
                    content_md: Some("# v2".to_owned()),
                    storage_key: None,
                },
            )
            .await
            .unwrap();
        assert_eq!(v2.version, 2);
        assert_eq!(v2.status, "draft");

        svc.approve_document(&user, v2.id).await.unwrap();
        let all = svc.list_documents(&user, None, None, false).await.unwrap();
        let v1_after = all.iter().find(|d| d.id == v1.id).unwrap();
        assert_eq!(v1_after.status, "obsolete");
        assert_eq!(audit_store.0.lock().unwrap().len(), 3);
    }
}
