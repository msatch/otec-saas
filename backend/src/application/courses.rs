//! Application service for Module 2: Course Catalog, Carpeta del Curso & 1-Click Diplomas.

use std::sync::Arc;
use std::time::Duration as StdDuration;

use async_trait::async_trait;
use chrono::{Datelike, Duration, Utc};
use rand::RngCore;
use serde::Serialize;
use serde_json::json;
use uuid::Uuid;

use crate::adapters::dynamodb::hash_token;
use crate::application::AuditTrailService;
use crate::domain::audit::AuditEvent;
use crate::domain::billing::PlanAction;
use crate::domain::entities::{
    BulkImportResult, BulkParticipantRow, BulkParticipantRowError, Clause8Checklist, Course,
    CourseRun, CourseRunDetail, CourseRunPage, CreateCourseRunInput, DiplomaPayload,
    DiplomaVerification, ListQuery, NewCourse, Participant, Relator, RelatorWarning, TokenKind,
    TokenRecord, UpdateCourseInput, UpdateCourseRunInput, UpdateParticipantInput,
};
use crate::domain::rut::Rut;
use crate::domain::templates::generate_diploma_code;
use crate::domain::tenant::TenantContext;
use crate::ports::{
    CourseOpsRepository, CourseRepository, EvidenceStorage, PlanGate, PortError, PortResult,
    ReadinessCache, RelatorSupplierRepository, SgcRepository, TokenStore,
};

const PRESIGN_TTL: StdDuration = StdDuration::from_secs(300);

/// Auxiliary read queries for Clause 8 checklist & public diploma verification.
#[async_trait]
pub trait CourseExtras: Send + Sync {
    async fn count_participant_surveys(&self, ctx: &TenantContext, run_id: Uuid)
        -> PortResult<i64>;
    async fn get_diploma_verification(
        &self,
        organization_id: Uuid,
        participant_id: Uuid,
        diploma_code: &str,
    ) -> PortResult<DiplomaVerification>;
}

#[derive(Debug, Clone, Serialize)]
pub struct CreatedCourseRun {
    pub course_run: CourseRun,
    pub relator_warning: Option<RelatorWarning>,
    pub participant_survey_url: String,
    pub client_survey_url: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct UpdatedCourseRun {
    #[serde(flatten)]
    pub course_run: CourseRun,
    pub relator_warning: Option<RelatorWarning>,
}

pub struct CourseOpsService {
    course_repo: Arc<dyn CourseRepository>,
    ops_repo: Arc<dyn CourseOpsRepository>,
    extras: Arc<dyn CourseExtras>,
    sgc_repo: Arc<dyn SgcRepository>,
    relator_repo: Arc<dyn RelatorSupplierRepository>,
    tokens: Arc<dyn TokenStore>,
    evidence: Arc<dyn EvidenceStorage>,
    audit: Arc<AuditTrailService>,
    readiness_cache: Arc<dyn ReadinessCache>,
    plan_gate: Arc<dyn PlanGate>,
}

fn generate_random_token() -> String {
    let mut bytes = [0u8; 32];
    rand::thread_rng().fill_bytes(&mut bytes);
    hex::encode(bytes)
}

pub fn relator_warning_for(relator: Option<&Relator>) -> Option<RelatorWarning> {
    let r = relator?;
    if r.status == "habilitado" {
        return None;
    }
    Some(RelatorWarning {
        code: "RELATOR_NOT_HABILITADO".to_owned(),
        status: r.status.clone(),
        message:
            "El relator asignado tiene documentos pendientes o evaluación vencida (Cláusula 7)."
                .to_owned(),
    })
}

pub fn compute_clause8_checklist(
    course: &Course,
    run: &CourseRun,
    relator: Option<&Relator>,
    participants: &[Participant],
    survey_count: i64,
) -> Clause8Checklist {
    crate::domain::readiness::compute_clause8_checklist(crate::domain::readiness::Clause8Input {
        has_syllabus: course.syllabus_key.is_some(),
        relator_habilitado: relator.is_some_and(|r| r.status == "habilitado"),
        has_attendance: run.attendance_key.is_some(),
        has_grades: run.grades_key.is_some()
            || participants.iter().any(|p| p.final_grade.is_some()),
        participant_survey_count: survey_count,
        issued_diploma_count: participants
            .iter()
            .filter(|p| p.passed == Some(true) && p.diploma_code.is_some())
            .count() as i64,
    })
}

fn is_participant_eligible(p: &Participant) -> bool {
    match p.passed {
        Some(true) => true,
        Some(false) => false,
        None => {
            p.attendance_pct.is_some_and(|a| a >= 75.0) && p.final_grade.is_none_or(|g| g >= 4.0)
        }
    }
}

impl CourseOpsService {
    #[allow(clippy::too_many_arguments)]
    pub fn new(
        course_repo: Arc<dyn CourseRepository>,
        ops_repo: Arc<dyn CourseOpsRepository>,
        extras: Arc<dyn CourseExtras>,
        sgc_repo: Arc<dyn SgcRepository>,
        relator_repo: Arc<dyn RelatorSupplierRepository>,
        tokens: Arc<dyn TokenStore>,
        evidence: Arc<dyn EvidenceStorage>,
        audit: Arc<AuditTrailService>,
        readiness_cache: Arc<dyn ReadinessCache>,
        plan_gate: Arc<dyn PlanGate>,
    ) -> Self {
        Self {
            course_repo,
            ops_repo,
            extras,
            sgc_repo,
            relator_repo,
            tokens,
            evidence,
            audit,
            readiness_cache,
            plan_gate,
        }
    }

    async fn invalidate_readiness(&self, organization_id: Uuid) {
        let year = Utc::now().year();
        let _ = self.readiness_cache.invalidate(organization_id, year).await;
    }

    pub async fn list_courses(&self, ctx: &TenantContext) -> PortResult<Vec<Course>> {
        self.course_repo.list(ctx).await
    }

    pub async fn create_course(&self, ctx: &TenantContext, new: NewCourse) -> PortResult<Course> {
        if !ctx.can_write() {
            return Err(PortError::Forbidden);
        }
        let name = new.name.trim().to_owned();
        if name.is_empty() || name.len() > 200 {
            return Err(PortError::Validation("name".to_owned()));
        }
        if !new.duration_hours.is_finite() || new.duration_hours <= 0.0 {
            return Err(PortError::Validation("duration_hours".to_owned()));
        }
        let course = self
            .course_repo
            .create(ctx, &NewCourse { name, ..new })
            .await?;
        self.audit
            .record(AuditEvent::new(
                ctx.organization_id,
                8,
                "course.created",
                Some(ctx.user_id),
                "course",
                &course.id.to_string(),
                json!({ "name": course.name }),
            ))
            .await?;
        self.invalidate_readiness(ctx.organization_id).await;
        Ok(course)
    }

    pub async fn update_course(
        &self,
        ctx: &TenantContext,
        course_id: Uuid,
        input: UpdateCourseInput,
    ) -> PortResult<Course> {
        if !ctx.can_write() {
            return Err(PortError::Forbidden);
        }
        if let Some(ref name) = input.name {
            if name.trim().is_empty() || name.len() > 200 {
                return Err(PortError::Validation("name".to_owned()));
            }
        }
        if let Some(hours) = input.duration_hours {
            if !hours.is_finite() || hours <= 0.0 {
                return Err(PortError::Validation("duration_hours".to_owned()));
            }
        }
        let course = self.ops_repo.update_course(ctx, course_id, &input).await?;
        self.invalidate_readiness(ctx.organization_id).await;
        Ok(course)
    }

    pub async fn list_runs(
        &self,
        ctx: &TenantContext,
        query: &ListQuery,
    ) -> PortResult<CourseRunPage> {
        if query
            .year
            .is_some_and(|year| !(1000..=9999).contains(&year))
            || (query.incomplete == Some(true) && query.year.is_none())
        {
            return Err(PortError::Validation(
                "Se requiere un año válido para consultar carpetas pendientes.".into(),
            ));
        }
        self.ops_repo.list_runs(ctx, query).await
    }

    pub async fn create_run(
        &self,
        ctx: &TenantContext,
        input: CreateCourseRunInput,
    ) -> PortResult<CreatedCourseRun> {
        if !ctx.can_write() {
            return Err(PortError::Forbidden);
        }
        self.plan_gate
            .check(ctx, PlanAction::CreateCourseRun)
            .await?;
        if let Some(ends) = input.ends_on {
            if ends < input.starts_on {
                return Err(PortError::Validation(
                    "ends_on no puede ser anterior a starts_on".to_owned(),
                ));
            }
        }

        let raw_participant = generate_random_token();
        let raw_client = generate_random_token();
        let participant_hash = hash_token(&raw_participant);
        let client_hash = hash_token(&raw_client);

        let run = self
            .ops_repo
            .create_run(ctx, &input, &participant_hash, &client_hash)
            .await?;

        let expires_at = Some(Utc::now() + Duration::days(180));
        self.tokens
            .put(
                &participant_hash,
                &TokenRecord {
                    kind: TokenKind::QrSurvey,
                    organization_id: ctx.organization_id,
                    subject_id: run.id.to_string(),
                    pin_hash: None,
                    expires_at,
                },
            )
            .await?;
        self.tokens
            .put(
                &client_hash,
                &TokenRecord {
                    kind: TokenKind::ClientSurvey,
                    organization_id: ctx.organization_id,
                    subject_id: run.id.to_string(),
                    pin_hash: None,
                    expires_at,
                },
            )
            .await?;

        let relator = match run.relator_id {
            Some(rid) => self.relator_repo.get_relator(ctx, rid).await.ok(),
            None => None,
        };
        let relator_warning = relator_warning_for(relator.as_ref());
        self.invalidate_readiness(ctx.organization_id).await;

        Ok(CreatedCourseRun {
            course_run: run,
            relator_warning,
            participant_survey_url: format!("/encuesta/{raw_participant}"),
            client_survey_url: format!("/encuesta/{raw_client}"),
        })
    }

    pub async fn get_run_detail(
        &self,
        ctx: &TenantContext,
        run_id: Uuid,
    ) -> PortResult<CourseRunDetail> {
        let run = self.ops_repo.get_run(ctx, run_id).await?;
        let courses = self.course_repo.list(ctx).await?;
        let course = courses
            .into_iter()
            .find(|c| c.id == run.course_id)
            .ok_or(PortError::NotFound)?;
        let relator = match run.relator_id {
            Some(rid) => self.relator_repo.get_relator(ctx, rid).await.ok(),
            None => None,
        };
        let participants = self.ops_repo.list_participants(ctx, run_id).await?;
        let passed_count = participants
            .iter()
            .filter(|p| p.passed == Some(true))
            .count() as i64;
        let survey_response_count = self.extras.count_participant_surveys(ctx, run_id).await?;
        let relator_warning = relator_warning_for(relator.as_ref());
        let checklist = compute_clause8_checklist(
            &course,
            &run,
            relator.as_ref(),
            &participants,
            survey_response_count,
        );

        Ok(CourseRunDetail {
            diploma_count: participants
                .iter()
                .filter(|p| p.diploma_code.is_some())
                .count() as i64,
            course_run: run,
            course,
            relator,
            relator_warning,
            checklist,
            participant_count: participants.len() as i64,
            passed_count,
            survey_response_count,
        })
    }

    pub async fn update_run(
        &self,
        ctx: &TenantContext,
        run_id: Uuid,
        input: UpdateCourseRunInput,
    ) -> PortResult<UpdatedCourseRun> {
        if !ctx.can_write() {
            return Err(PortError::Forbidden);
        }
        let run = self.ops_repo.update_run(ctx, run_id, &input).await?;
        let relator = match run.relator_id {
            Some(rid) => self.relator_repo.get_relator(ctx, rid).await.ok(),
            None => None,
        };
        let relator_warning = relator_warning_for(relator.as_ref());
        self.invalidate_readiness(ctx.organization_id).await;
        Ok(UpdatedCourseRun {
            course_run: run,
            relator_warning,
        })
    }

    pub async fn close_run(&self, ctx: &TenantContext, run_id: Uuid) -> PortResult<CourseRun> {
        if !ctx.can_write() {
            return Err(PortError::Forbidden);
        }
        let run = self.ops_repo.close_run(ctx, run_id).await?;
        self.audit
            .record(AuditEvent::new(
                ctx.organization_id,
                8,
                "course_run_closed",
                Some(ctx.user_id),
                "course_run",
                &run.id.to_string(),
                json!({ "course_id": run.course_id }),
            ))
            .await?;
        self.invalidate_readiness(ctx.organization_id).await;
        Ok(run)
    }

    pub async fn list_participants(
        &self,
        ctx: &TenantContext,
        run_id: Uuid,
    ) -> PortResult<Vec<Participant>> {
        self.ops_repo.list_participants(ctx, run_id).await
    }

    pub async fn bulk_import_participants(
        &self,
        ctx: &TenantContext,
        run_id: Uuid,
        rows: Vec<BulkParticipantRow>,
    ) -> PortResult<BulkImportResult> {
        if !ctx.can_write() {
            return Err(PortError::Forbidden);
        }
        let mut valid_rows = Vec::new();
        let mut errors = Vec::new();

        for (idx, row) in rows.into_iter().enumerate() {
            let row_num = idx + 1;
            if row.full_name.trim().is_empty() {
                errors.push(BulkParticipantRowError {
                    row: row_num,
                    rut: row.rut,
                    error: "Nombre completo requerido".to_owned(),
                });
                continue;
            }
            match Rut::parse(&row.rut) {
                Ok(parsed) => {
                    valid_rows.push(BulkParticipantRow {
                        full_name: row.full_name.trim().to_owned(),
                        rut: parsed.formatted(),
                        email: row.email.map(|e| e.trim().to_owned()),
                        whatsapp_phone: row.whatsapp_phone.map(|p| p.trim().to_owned()),
                    });
                }
                Err(_) => {
                    errors.push(BulkParticipantRowError {
                        row: row_num,
                        rut: row.rut,
                        error: "RUT inválido".to_owned(),
                    });
                }
            }
        }

        let (imported, skipped_duplicates) = if valid_rows.is_empty() {
            (0, 0)
        } else {
            self.ops_repo
                .bulk_insert_participants(ctx, run_id, &valid_rows)
                .await?
        };
        if imported > 0 {
            self.invalidate_readiness(ctx.organization_id).await;
        }
        Ok(BulkImportResult {
            imported,
            skipped: skipped_duplicates,
            errors,
        })
    }

    pub async fn update_participant(
        &self,
        ctx: &TenantContext,
        run_id: Uuid,
        participant_id: Uuid,
        input: UpdateParticipantInput,
    ) -> PortResult<Participant> {
        if !ctx.can_write() {
            return Err(PortError::Forbidden);
        }
        if let Some(g) = input.final_grade {
            if !g.is_finite() || !(1.0..=7.0).contains(&g) {
                return Err(PortError::Validation(
                    "final_grade debe estar entre 1.0 y 7.0".to_owned(),
                ));
            }
        }
        if let Some(a) = input.attendance_pct {
            if !a.is_finite() || !(0.0..=100.0).contains(&a) {
                return Err(PortError::Validation(
                    "attendance_pct debe estar entre 0 y 100".to_owned(),
                ));
            }
        }
        let participant = self
            .ops_repo
            .update_participant(ctx, run_id, participant_id, &input)
            .await?;
        self.invalidate_readiness(ctx.organization_id).await;
        Ok(participant)
    }

    pub async fn issue_diplomas(
        &self,
        ctx: &TenantContext,
        run_id: Uuid,
    ) -> PortResult<Vec<DiplomaPayload>> {
        if !ctx.can_write() {
            return Err(PortError::Forbidden);
        }
        self.plan_gate.check(ctx, PlanAction::IssueDiplomas).await?;
        let org = self.sgc_repo.get_current_organization(ctx).await?;
        let run = self.ops_repo.get_run(ctx, run_id).await?;
        let courses = self.course_repo.list(ctx).await?;
        let course = courses
            .into_iter()
            .find(|c| c.id == run.course_id)
            .ok_or(PortError::NotFound)?;
        let participants = self.ops_repo.list_participants(ctx, run_id).await?;

        let logo_url = match org.logo_key.as_deref() {
            Some(k) => self
                .evidence
                .presign_get(ctx.organization_id, k, PRESIGN_TTL)
                .await
                .ok(),
            None => None,
        };
        let director_signature_url = match org.director_signature_key.as_deref() {
            Some(k) => self
                .evidence
                .presign_get(ctx.organization_id, k, PRESIGN_TTL)
                .await
                .ok(),
            None => None,
        };

        let year = run.starts_on.year();
        let mut diplomas = Vec::new();
        for p in participants.into_iter().filter(is_participant_eligible) {
            let code = match p.diploma_code {
                Some(existing) => existing,
                None => {
                    let generated = generate_diploma_code(year, ctx.organization_id, p.id);
                    let updated = self
                        .ops_repo
                        .assign_diploma_code(ctx, p.id, &generated)
                        .await?;
                    let final_code = updated.diploma_code.unwrap_or(generated);
                    let code_hash = hash_token(&final_code);
                    let _ = self
                        .tokens
                        .put(
                            &code_hash,
                            &TokenRecord {
                                kind: TokenKind::DiplomaVerify,
                                organization_id: ctx.organization_id,
                                subject_id: p.id.to_string(),
                                pin_hash: None,
                                expires_at: None,
                            },
                        )
                        .await;
                    final_code
                }
            };
            diplomas.push(DiplomaPayload {
                otec_legal_name: org.legal_name.clone(),
                otec_brand_name: org.brand_name.clone(),
                otec_rut: org.rut.clone(),
                logo_url: logo_url.clone(),
                director_name: org.director_name.clone(),
                director_signature_url: director_signature_url.clone(),
                course_name: course.name.clone(),
                sence_code: course.sence_code.clone(),
                duration_hours: course.duration_hours,
                starts_on: run.starts_on,
                ends_on: run.ends_on,
                participant_name: p.full_name,
                participant_rut: p.rut,
                verify_url: format!("/verificar/{code}"),
                diploma_code: code,
            });
        }

        self.audit
            .record(AuditEvent::new(
                ctx.organization_id,
                8,
                "diplomas_issued",
                Some(ctx.user_id),
                "course_run",
                &run_id.to_string(),
                json!({ "count": diplomas.len() }),
            ))
            .await?;
        self.invalidate_readiness(ctx.organization_id).await;
        Ok(diplomas)
    }

    pub async fn verify_diploma(&self, diploma_code: &str) -> PortResult<DiplomaVerification> {
        let code = diploma_code.trim().to_uppercase();
        if code.is_empty() {
            return Err(PortError::NotFound);
        }
        let code_hash = hash_token(&code);
        let record = self
            .tokens
            .get(&code_hash)
            .await?
            .ok_or(PortError::NotFound)?;
        if record.kind != TokenKind::DiplomaVerify {
            return Err(PortError::NotFound);
        }
        let participant_id =
            Uuid::parse_str(&record.subject_id).map_err(|_| PortError::NotFound)?;
        self.extras
            .get_diploma_verification(record.organization_id, participant_id, &code)
            .await
    }
}

#[cfg(test)]
mod tests {
    use std::collections::HashMap;
    use std::sync::Mutex;

    use chrono::NaiveDate;

    use super::*;
    use crate::domain::entities::{
        CompleteOnboardingInput, CreateEvaluationInput, CreateRelatorInput, CreateSgcDocumentInput,
        CreateSupplierInput, Evaluation, OrganizationProfile, ReadinessReport, SgcDocument,
        Supplier, UpdateOrganizationInput, UpdateRelatorInput, UpdateSgcDocumentInput,
        UpdateSupplierInput,
    };
    use crate::domain::nch2728::Modality;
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

    struct FakePlanGate;
    #[async_trait]
    impl PlanGate for FakePlanGate {
        async fn check(&self, _: &TenantContext, _: PlanAction) -> PortResult<()> {
            Ok(())
        }
    }

    struct FakeTokens(Mutex<HashMap<String, TokenRecord>>);
    #[async_trait]
    impl TokenStore for FakeTokens {
        async fn put(&self, hash: &str, rec: &TokenRecord) -> PortResult<()> {
            self.0.lock().unwrap().insert(hash.to_owned(), rec.clone());
            Ok(())
        }
        async fn get(&self, hash: &str) -> PortResult<Option<TokenRecord>> {
            Ok(self.0.lock().unwrap().get(hash).cloned())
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

    struct FakeSgc(OrganizationProfile);
    #[async_trait]
    impl SgcRepository for FakeSgc {
        async fn get_current_organization(
            &self,
            _: &TenantContext,
        ) -> PortResult<OrganizationProfile> {
            Ok(self.0.clone())
        }
        async fn update_organization(
            &self,
            _: &TenantContext,
            _: &UpdateOrganizationInput,
        ) -> PortResult<OrganizationProfile> {
            Ok(self.0.clone())
        }
        async fn complete_onboarding(
            &self,
            _: &TenantContext,
            _: &CompleteOnboardingInput,
        ) -> PortResult<(OrganizationProfile, usize, usize)> {
            Ok((self.0.clone(), 0, 0))
        }
        async fn list_documents(
            &self,
            _: &TenantContext,
            _: Option<i16>,
            _: Option<&str>,
            _: bool,
        ) -> PortResult<Vec<SgcDocument>> {
            Ok(vec![])
        }
        async fn create_document(
            &self,
            _: &TenantContext,
            _: &CreateSgcDocumentInput,
        ) -> PortResult<SgcDocument> {
            Err(PortError::NotFound)
        }
        async fn update_document(
            &self,
            _: &TenantContext,
            _: Uuid,
            _: &UpdateSgcDocumentInput,
        ) -> PortResult<SgcDocument> {
            Err(PortError::NotFound)
        }
        async fn approve_document(&self, _: &TenantContext, _: Uuid) -> PortResult<SgcDocument> {
            Err(PortError::NotFound)
        }
        async fn new_document_version(
            &self,
            _: &TenantContext,
            _: Uuid,
            _: &UpdateSgcDocumentInput,
        ) -> PortResult<SgcDocument> {
            Err(PortError::NotFound)
        }
    }

    struct FakeRelatorRepo(Option<Relator>);
    #[async_trait]
    impl RelatorSupplierRepository for FakeRelatorRepo {
        async fn list_relators(&self, _: &TenantContext) -> PortResult<Vec<Relator>> {
            Ok(vec![])
        }
        async fn get_relator(&self, _: &TenantContext, _: Uuid) -> PortResult<Relator> {
            self.0.clone().ok_or(PortError::NotFound)
        }
        async fn create_relator(
            &self,
            _: &TenantContext,
            _: &CreateRelatorInput,
        ) -> PortResult<Relator> {
            Err(PortError::NotFound)
        }
        async fn update_relator(
            &self,
            _: &TenantContext,
            _: Uuid,
            _: &UpdateRelatorInput,
        ) -> PortResult<Relator> {
            Err(PortError::NotFound)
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
            _: &TenantContext,
            _: &str,
            _: Uuid,
            _: &CreateEvaluationInput,
        ) -> PortResult<Evaluation> {
            Err(PortError::NotFound)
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

    struct FakeCourseStore {
        course: Course,
        run: Mutex<CourseRun>,
        participants: Mutex<Vec<Participant>>,
    }

    #[async_trait]
    impl CourseRepository for FakeCourseStore {
        async fn list(&self, _: &TenantContext) -> PortResult<Vec<Course>> {
            Ok(vec![self.course.clone()])
        }
        async fn create(&self, _: &TenantContext, _: &NewCourse) -> PortResult<Course> {
            Ok(self.course.clone())
        }
    }

    #[async_trait]
    impl CourseOpsRepository for FakeCourseStore {
        async fn update_course(
            &self,
            _: &TenantContext,
            _: Uuid,
            _: &UpdateCourseInput,
        ) -> PortResult<Course> {
            Ok(self.course.clone())
        }
        async fn list_runs(&self, _: &TenantContext, _: &ListQuery) -> PortResult<CourseRunPage> {
            Ok(CourseRunPage::default())
        }
        async fn create_run(
            &self,
            _: &TenantContext,
            _: &CreateCourseRunInput,
            _: &str,
            _: &str,
        ) -> PortResult<CourseRun> {
            Ok(self.run.lock().unwrap().clone())
        }
        async fn get_run(&self, _: &TenantContext, _: Uuid) -> PortResult<CourseRun> {
            Ok(self.run.lock().unwrap().clone())
        }
        async fn update_run(
            &self,
            _: &TenantContext,
            _: Uuid,
            _: &UpdateCourseRunInput,
        ) -> PortResult<CourseRun> {
            Ok(self.run.lock().unwrap().clone())
        }
        async fn close_run(&self, _: &TenantContext, _: Uuid) -> PortResult<CourseRun> {
            let mut r = self.run.lock().unwrap();
            r.status = "closed".to_owned();
            r.closed_at = Some(Utc::now());
            Ok(r.clone())
        }
        async fn list_participants(
            &self,
            _: &TenantContext,
            _: Uuid,
        ) -> PortResult<Vec<Participant>> {
            Ok(self.participants.lock().unwrap().clone())
        }
        async fn bulk_insert_participants(
            &self,
            _: &TenantContext,
            run_id: Uuid,
            rows: &[BulkParticipantRow],
        ) -> PortResult<(usize, usize)> {
            let mut list = self.participants.lock().unwrap();
            let mut imp = 0;
            let mut skip = 0;
            for r in rows {
                if list.iter().any(|p| p.rut == r.rut) {
                    skip += 1;
                } else {
                    list.push(Participant {
                        id: Uuid::new_v4(),
                        course_run_id: run_id,
                        rut: r.rut.clone(),
                        full_name: r.full_name.clone(),
                        email: r.email.clone(),
                        whatsapp_phone: r.whatsapp_phone.clone(),
                        attendance_pct: Some(100.0),
                        final_grade: Some(6.5),
                        passed: Some(true),
                        diploma_code: None,
                        survey_completed_at: None,
                    });
                    imp += 1;
                }
            }
            Ok((imp, skip))
        }
        async fn update_participant(
            &self,
            _: &TenantContext,
            _: Uuid,
            pid: Uuid,
            _: &UpdateParticipantInput,
        ) -> PortResult<Participant> {
            self.participants
                .lock()
                .unwrap()
                .iter()
                .find(|p| p.id == pid)
                .cloned()
                .ok_or(PortError::NotFound)
        }
        async fn assign_diploma_code(
            &self,
            _: &TenantContext,
            pid: Uuid,
            code: &str,
        ) -> PortResult<Participant> {
            let mut list = self.participants.lock().unwrap();
            let p = list
                .iter_mut()
                .find(|p| p.id == pid)
                .ok_or(PortError::NotFound)?;
            p.diploma_code = Some(code.to_owned());
            Ok(p.clone())
        }
    }

    #[async_trait]
    impl CourseExtras for FakeCourseStore {
        async fn count_participant_surveys(&self, _: &TenantContext, _: Uuid) -> PortResult<i64> {
            Ok(1)
        }
        async fn get_diploma_verification(
            &self,
            _: Uuid,
            pid: Uuid,
            code: &str,
        ) -> PortResult<DiplomaVerification> {
            let list = self.participants.lock().unwrap();
            let p = list
                .iter()
                .find(|p| p.id == pid)
                .ok_or(PortError::NotFound)?;
            Ok(DiplomaVerification {
                valid: true,
                diploma_code: code.to_owned(),
                participant_name: p.full_name.clone(),
                participant_rut_masked: "**.***678-5".to_owned(),
                course_name: self.course.name.clone(),
                sence_code: self.course.sence_code.clone(),
                duration_hours: self.course.duration_hours,
                starts_on: self.run.lock().unwrap().starts_on,
                ends_on: None,
                otec_legal_name: "Demo OTEC SpA".to_owned(),
                otec_rut: "76.123.456-K".to_owned(),
                issued_at: Utc::now(),
            })
        }
    }

    #[tokio::test]
    async fn bulk_import_validates_rut_and_diplomas_verify_publicly() {
        let org_id = Uuid::new_v4();
        let course_id = Uuid::new_v4();
        let run_id = Uuid::new_v4();
        let relator_id = Uuid::new_v4();
        let store = Arc::new(FakeCourseStore {
            course: Course {
                id: course_id,
                organization_id: org_id,
                name: "Excel Avanzado".to_owned(),
                sence_code: Some("123456".to_owned()),
                modality: Modality::Sincronico,
                duration_hours: 16.0,
                syllabus_key: Some("orgs/x/courses/y/syllabus.pdf".to_owned()),
                objectives: None,
                evaluation_method: None,
                active: true,
                created_at: Utc::now(),
            },
            run: Mutex::new(CourseRun {
                id: run_id,
                course_id,
                course_name: Some("Excel Avanzado".to_owned()),
                relator_id: Some(relator_id),
                client_company: None,
                otic_name: None,
                starts_on: NaiveDate::from_ymd_opt(2026, 5, 1).unwrap(),
                ends_on: None,
                status: "in_progress".to_owned(),
                attendance_key: None,
                grades_key: None,
                unlock_diploma_on_survey: true,
                closed_at: None,
            }),
            participants: Mutex::new(vec![]),
        });
        let relator = Relator {
            id: relator_id,
            rut: "12.345.678-5".to_owned(),
            full_name: "Juan Relator".to_owned(),
            email: None,
            whatsapp_phone: None,
            specialties: vec![],
            status: "docs_pendientes".to_owned(),
            cv_key: None,
            degrees_key: None,
            contract_key: None,
            reuf_key: None,
            last_evaluated_at: None,
        };
        let tokens = Arc::new(FakeTokens(Mutex::new(HashMap::new())));
        let svc = CourseOpsService::new(
            store.clone(),
            store.clone(),
            store.clone(),
            Arc::new(FakeSgc(OrganizationProfile {
                id: org_id,
                slug: "demo".to_owned(),
                legal_name: "Demo OTEC SpA".to_owned(),
                brand_name: Some("Demo".to_owned()),
                rut: "76.123.456-K".to_owned(),
                sence_code: None,
                director_name: Some("María Pérez".to_owned()),
                logo_key: None,
                director_signature_key: None,
                modalities: vec!["sincronico".to_owned()],
                team_size: None,
                uses_franquicia_tributaria: true,
                certifying_body: None,
                next_audit_date: None,
                onboarding_completed_at: None,
                plan: "trial".to_owned(),
            })),
            Arc::new(FakeRelatorRepo(Some(relator))),
            tokens,
            Arc::new(FakeEvidence),
            Arc::new(AuditTrailService::new(Arc::new(FakeAudit(Mutex::new(
                vec![],
            ))))),
            Arc::new(FakeCache),
            Arc::new(FakePlanGate),
        );

        let ctx = TenantContext {
            organization_id: org_id,
            user_id: Uuid::new_v4(),
            role: Role::QualityCoordinator,
        };

        // Relator guardrail warning on docs_pendientes
        let detail = svc.get_run_detail(&ctx, run_id).await.unwrap();
        assert_eq!(
            detail.relator_warning.as_ref().map(|w| w.code.as_str()),
            Some("RELATOR_NOT_HABILITADO")
        );

        // Bulk import rejects bad RUT and imports valid RUT
        let import = svc
            .bulk_import_participants(
                &ctx,
                run_id,
                vec![
                    BulkParticipantRow {
                        full_name: "Ana Gómez".to_owned(),
                        rut: "12345678-5".to_owned(),
                        email: None,
                        whatsapp_phone: None,
                    },
                    BulkParticipantRow {
                        full_name: "Pedro Malo".to_owned(),
                        rut: "12345678-9".to_owned(),
                        email: None,
                        whatsapp_phone: None,
                    },
                ],
            )
            .await
            .unwrap();
        assert_eq!(import.imported, 1);
        assert_eq!(import.errors.len(), 1);
        assert_eq!(import.errors[0].row, 2);

        // Eligibility inferred from attendance and grade does not record an explicit pass.
        store.participants.lock().unwrap()[0].passed = None;
        // Issue diplomas and verify publicly
        let diplomas = svc.issue_diplomas(&ctx, run_id).await.unwrap();
        assert_eq!(diplomas.len(), 1);
        assert!(diplomas[0].diploma_code.starts_with("OTEC-2026-"));

        let verified = svc.verify_diploma(&diplomas[0].diploma_code).await.unwrap();
        assert!(verified.valid);
        let detail = svc.get_run_detail(&ctx, run_id).await.unwrap();
        assert_eq!(detail.diploma_count, 1);
        assert!(!detail.checklist.diplomas_issued);
        store.participants.lock().unwrap()[0].passed = Some(true);
        assert!(
            svc.get_run_detail(&ctx, run_id)
                .await
                .unwrap()
                .checklist
                .diplomas_issued
        );
        assert!(matches!(
            svc.list_runs(
                &ctx,
                &ListQuery {
                    incomplete: Some(true),
                    ..Default::default()
                }
            )
            .await,
            Err(PortError::Validation(_))
        ));
        let closed = svc.close_run(&ctx, run_id).await.unwrap();
        assert_eq!(closed.status, "closed");
        assert!(closed.closed_at.is_some());
        assert_eq!(verified.participant_name, "Ana Gómez");
    }
}
