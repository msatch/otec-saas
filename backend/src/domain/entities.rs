//! Domain entities, DTOs, and input models for the 5 V1 modules (SDD specs/00..05).

use chrono::{DateTime, NaiveDate, Utc};
use serde::{Deserialize, Serialize};
use uuid::Uuid;

use super::audit::AuditEvent;
use super::nch2728::Modality;

// ---------------------------------------------------------------------------
// Pagination & List Meta
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, Copy, Serialize, Deserialize)]
pub struct ListMeta {
    pub total: i64,
    pub limit: i64,
    pub offset: i64,
}

#[derive(Debug, Clone, Default, Deserialize)]
pub struct ListQuery {
    pub limit: Option<i64>,
    pub offset: Option<i64>,
    pub search: Option<String>,
    pub status: Option<String>,
    pub year: Option<i16>,
}

impl ListQuery {
    pub fn normalized_limit(&self) -> i64 {
        self.limit.unwrap_or(50).clamp(1, 200)
    }

    pub fn normalized_offset(&self) -> i64 {
        self.offset.unwrap_or(0).max(0)
    }
}

// ---------------------------------------------------------------------------
// Module 1: Organization, Onboarding & SGC Lista Maestra
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Organization {
    pub id: Uuid,
    pub slug: String,
    pub legal_name: String,
    pub rut: String,
    pub sence_code: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct OrganizationProfile {
    pub id: Uuid,
    pub slug: String,
    pub legal_name: String,
    pub brand_name: Option<String>,
    pub rut: String,
    pub sence_code: Option<String>,
    pub director_name: Option<String>,
    pub logo_key: Option<String>,
    pub director_signature_key: Option<String>,
    pub modalities: Vec<String>,
    pub team_size: Option<String>,
    pub uses_franquicia_tributaria: bool,
    pub certifying_body: Option<String>,
    pub next_audit_date: Option<NaiveDate>,
    pub onboarding_completed_at: Option<DateTime<Utc>>,
    pub plan: String,
}

#[derive(Debug, Clone, Deserialize)]
pub struct UpdateOrganizationInput {
    pub brand_name: Option<String>,
    pub director_name: Option<String>,
    pub logo_key: Option<String>,
    pub director_signature_key: Option<String>,
    pub modalities: Option<Vec<String>>,
    pub team_size: Option<String>,
    pub uses_franquicia_tributaria: Option<bool>,
    pub certifying_body: Option<String>,
    pub next_audit_date: Option<NaiveDate>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct CompleteOnboardingInput {
    pub brand_name: String,
    pub director_name: String,
    pub modalities: Vec<String>,
    pub team_size: String,
    pub uses_franquicia_tributaria: bool,
    pub certifying_body: String,
    pub next_audit_date: Option<NaiveDate>,
    pub logo_key: Option<String>,
    pub director_signature_key: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
pub struct OnboardingResult {
    pub organization: OrganizationProfile,
    pub generated_documents: usize,
    pub seeded_objectives: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SgcDocument {
    pub id: Uuid,
    pub code: String,
    pub title: String,
    pub version: i32,
    pub clause: i16,
    pub status: String,
    pub content_md: Option<String>,
    pub storage_key: Option<String>,
    pub approved_by: Option<Uuid>,
    pub approved_at: Option<DateTime<Utc>>,
    pub updated_at: DateTime<Utc>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct CreateSgcDocumentInput {
    pub code: String,
    pub title: String,
    pub clause: i16,
    pub content_md: Option<String>,
    pub storage_key: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct UpdateSgcDocumentInput {
    pub title: Option<String>,
    pub content_md: Option<String>,
    pub storage_key: Option<String>,
}

// ---------------------------------------------------------------------------
// Module 2: Course Catalog, Carpeta del Curso & Diplomas
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Course {
    pub id: Uuid,
    pub organization_id: Uuid,
    pub name: String,
    pub sence_code: Option<String>,
    pub modality: Modality,
    pub duration_hours: f64,
    pub syllabus_key: Option<String>,
    pub objectives: Option<String>,
    pub evaluation_method: Option<String>,
    pub active: bool,
    pub created_at: DateTime<Utc>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct NewCourse {
    pub name: String,
    pub sence_code: Option<String>,
    pub modality: Modality,
    pub duration_hours: f64,
    pub syllabus_key: Option<String>,
    pub objectives: Option<String>,
    pub evaluation_method: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct UpdateCourseInput {
    pub name: Option<String>,
    pub sence_code: Option<String>,
    pub modality: Option<Modality>,
    pub duration_hours: Option<f64>,
    pub syllabus_key: Option<String>,
    pub objectives: Option<String>,
    pub evaluation_method: Option<String>,
    pub active: Option<bool>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RelatorWarning {
    pub code: String,
    pub status: String,
    pub message: String,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
pub struct Clause8Checklist {
    pub syllabus_linked: bool,
    pub relator_habilitado: bool,
    pub attendance_attached: bool,
    pub grades_recorded: bool,
    pub surveys_collected: bool,
    pub diplomas_issued: bool,
    pub completed_count: u8,
    pub total_count: u8,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CourseRun {
    pub id: Uuid,
    pub course_id: Uuid,
    pub course_name: Option<String>,
    pub relator_id: Option<Uuid>,
    pub client_company: Option<String>,
    pub otic_name: Option<String>,
    pub starts_on: NaiveDate,
    pub ends_on: Option<NaiveDate>,
    pub status: String,
    pub attendance_key: Option<String>,
    pub grades_key: Option<String>,
    pub unlock_diploma_on_survey: bool,
    pub closed_at: Option<DateTime<Utc>>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct CreateCourseRunInput {
    pub course_id: Uuid,
    pub relator_id: Option<Uuid>,
    pub client_company: Option<String>,
    pub otic_name: Option<String>,
    pub starts_on: NaiveDate,
    pub ends_on: Option<NaiveDate>,
    pub unlock_diploma_on_survey: Option<bool>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct UpdateCourseRunInput {
    pub relator_id: Option<Uuid>,
    pub client_company: Option<String>,
    pub otic_name: Option<String>,
    pub starts_on: Option<NaiveDate>,
    pub ends_on: Option<NaiveDate>,
    pub attendance_key: Option<String>,
    pub grades_key: Option<String>,
    pub unlock_diploma_on_survey: Option<bool>,
    pub status: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
pub struct CourseRunDetail {
    pub run: CourseRun,
    pub course: Course,
    pub relator: Option<Relator>,
    pub relator_warning: Option<RelatorWarning>,
    pub checklist: Clause8Checklist,
    pub participant_count: i64,
    pub survey_count: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Participant {
    pub id: Uuid,
    pub course_run_id: Uuid,
    pub rut: String,
    pub full_name: String,
    pub email: Option<String>,
    pub whatsapp_phone: Option<String>,
    pub attendance_pct: Option<f64>,
    pub final_grade: Option<f64>,
    pub passed: Option<bool>,
    pub diploma_code: Option<String>,
    pub survey_completed_at: Option<DateTime<Utc>>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct BulkParticipantRow {
    pub full_name: String,
    pub rut: String,
    pub email: Option<String>,
    pub whatsapp_phone: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
pub struct BulkParticipantRowError {
    pub row: usize,
    pub rut: String,
    pub error: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct BulkImportResult {
    pub imported: usize,
    pub skipped_duplicates: usize,
    pub errors: Vec<BulkParticipantRowError>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct UpdateParticipantInput {
    pub attendance_pct: Option<f64>,
    pub final_grade: Option<f64>,
    pub passed: Option<bool>,
}

#[derive(Debug, Clone, Serialize)]
pub struct DiplomaPayload {
    pub otec_legal_name: String,
    pub otec_brand_name: Option<String>,
    pub otec_rut: String,
    pub logo_url: Option<String>,
    pub director_name: Option<String>,
    pub director_signature_url: Option<String>,
    pub course_name: String,
    pub sence_code: Option<String>,
    pub duration_hours: f64,
    pub starts_on: NaiveDate,
    pub ends_on: Option<NaiveDate>,
    pub participant_name: String,
    pub participant_rut: String,
    pub diploma_code: String,
    pub verify_url: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct DiplomaVerification {
    pub valid: bool,
    pub diploma_code: String,
    pub participant_name: String,
    pub participant_rut_masked: String,
    pub course_name: String,
    pub sence_code: Option<String>,
    pub duration_hours: f64,
    pub starts_on: NaiveDate,
    pub ends_on: Option<NaiveDate>,
    pub otec_legal_name: String,
    pub otec_rut: String,
    pub issued_at: DateTime<Utc>,
}

// ---------------------------------------------------------------------------
// Module 3: Relators, Self-Service Magic Upload & Critical Suppliers
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Relator {
    pub id: Uuid,
    pub rut: String,
    pub full_name: String,
    pub email: Option<String>,
    pub whatsapp_phone: Option<String>,
    pub specialties: Vec<String>,
    pub status: String,
    pub cv_key: Option<String>,
    pub degrees_key: Option<String>,
    pub contract_key: Option<String>,
    pub reuf_key: Option<String>,
    pub last_evaluated_at: Option<DateTime<Utc>>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct CreateRelatorInput {
    pub rut: String,
    pub full_name: String,
    pub email: Option<String>,
    pub whatsapp_phone: Option<String>,
    pub specialties: Option<Vec<String>>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct UpdateRelatorInput {
    pub full_name: Option<String>,
    pub email: Option<String>,
    pub whatsapp_phone: Option<String>,
    pub specialties: Option<Vec<String>>,
    pub cv_key: Option<String>,
    pub degrees_key: Option<String>,
    pub contract_key: Option<String>,
    pub reuf_key: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
pub struct RelatorUploadLink {
    pub upload_url: String,
    pub expires_at: DateTime<Utc>,
}

#[derive(Debug, Clone, Serialize)]
pub struct RelatorPublicPortalInfo {
    pub otec_name: String,
    pub full_name: String,
    pub rut: String,
    pub email: Option<String>,
    pub whatsapp_phone: Option<String>,
    pub specialties: Vec<String>,
    pub has_cv: bool,
    pub has_degrees: bool,
    pub has_contract: bool,
    pub has_reuf: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Supplier {
    pub id: Uuid,
    pub rut: String,
    pub name: String,
    pub category: Option<String>,
    pub critical: bool,
    pub selection_criteria: Option<String>,
    pub status: String,
    pub next_evaluation_on: Option<NaiveDate>,
    pub last_evaluated_at: Option<DateTime<Utc>>,
    pub last_score: Option<f64>,
    pub renewal_status: String,
}

#[derive(Debug, Clone, Deserialize)]
pub struct CreateSupplierInput {
    pub rut: String,
    pub name: String,
    pub category: Option<String>,
    pub critical: bool,
    pub selection_criteria: Option<String>,
    pub next_evaluation_on: Option<NaiveDate>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct UpdateSupplierInput {
    pub name: Option<String>,
    pub category: Option<String>,
    pub critical: Option<bool>,
    pub selection_criteria: Option<String>,
    pub next_evaluation_on: Option<NaiveDate>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Evaluation {
    pub id: Uuid,
    pub subject_type: String,
    pub subject_id: Uuid,
    pub period_year: i16,
    pub survey_avg: Option<f64>,
    pub coordinator_score: f64,
    pub form_json: serde_json::Value,
    pub notes: Option<String>,
    pub evaluated_by: Option<Uuid>,
    pub evaluated_at: DateTime<Utc>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct CreateEvaluationInput {
    pub period_year: i16,
    pub coordinator_score: f64,
    pub form_json: Option<serde_json::Value>,
    pub notes: Option<String>,
}

// ---------------------------------------------------------------------------
// Module 4: QR/WhatsApp Surveys, Buzón de Reclamos & Quality KPIs
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, Serialize)]
pub struct SurveyLinks {
    pub participant_survey_url: String,
    pub participant_whatsapp_url: String,
    pub client_survey_url: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct SurveyPublicInfo {
    pub otec_name: String,
    pub course_name: String,
    pub starts_on: NaiveDate,
    pub ends_on: Option<NaiveDate>,
    pub relator_name: Option<String>,
    pub respondent_type: String,
    pub unlock_diploma_on_survey: bool,
}

#[derive(Debug, Clone, Deserialize)]
pub struct SubmitSurveyInput {
    pub scores: serde_json::Value,
    pub comment: Option<String>,
    pub participant_rut: Option<String>,
    pub participant_email: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
pub struct SurveySubmitResult {
    pub recorded: bool,
    pub unlocked_diploma_code: Option<String>,
    pub verify_url: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
pub struct ComplaintPublicOrg {
    pub slug: String,
    pub legal_name: String,
    pub brand_name: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct SubmitComplaintInput {
    pub kind: String,
    pub description: String,
    pub contact: String,
    pub course_run_id: Option<Uuid>,
}

#[derive(Debug, Clone, Serialize)]
pub struct ComplaintTicket {
    pub ticket_id: Uuid,
    pub received_at: DateTime<Utc>,
    pub sla_due_on: NaiveDate,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct QualityObjective {
    pub id: Uuid,
    pub name: String,
    pub metric_key: Option<String>,
    pub operator: String,
    pub target_value: f64,
    pub unit: String,
    pub current_value: Option<f64>,
    pub year: i16,
}

#[derive(Debug, Clone, Deserialize)]
pub struct UpdateQualityObjectiveInput {
    pub name: Option<String>,
    pub target_value: Option<f64>,
    pub operator: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
pub struct KpiMonthlyPoint {
    pub month: String,
    pub participant_pct: f64,
    pub response_count: i64,
}

#[derive(Debug, Clone, Serialize)]
pub struct KpiModalityPoint {
    pub modality: String,
    pub participant_pct: f64,
    pub run_count: i64,
}

#[derive(Debug, Clone, Serialize)]
pub struct LowScoreAlert {
    pub course_run_id: Uuid,
    pub course_name: String,
    pub participant_pct: f64,
    pub response_count: i64,
}

#[derive(Debug, Clone, Serialize)]
pub struct KpiSummary {
    pub year: i16,
    pub participant_satisfaction: Option<f64>,
    pub client_satisfaction: Option<f64>,
    pub folder_completeness: Option<f64>,
    pub complaint_sla: Option<f64>,
    pub relator_avg_score: Option<f64>,
    pub objectives: Vec<QualityObjective>,
    pub monthly_trend: Vec<KpiMonthlyPoint>,
    pub by_modality: Vec<KpiModalityPoint>,
    pub low_score_alerts: Vec<LowScoreAlert>,
}

// ---------------------------------------------------------------------------
// Module 5: CAPA, Internal Audits, Management Reviews, Readiness & Audit Room
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct NonConformity {
    pub id: Uuid,
    pub origin: String,
    pub clause: i16,
    pub description: String,
    pub course_run_id: Option<Uuid>,
    pub root_cause: Option<String>,
    pub root_cause_5_whys: serde_json::Value,
    pub corrective_action: Option<String>,
    pub action_plan_json: serde_json::Value,
    pub owner_name: Option<String>,
    pub due_on: Option<NaiveDate>,
    pub status: String,
    pub efficacy_check_due_at: Option<NaiveDate>,
    pub efficacy_result: Option<String>,
    pub efficacy_verified_at: Option<DateTime<Utc>>,
    pub complainant_contact: Option<String>,
    pub resolved_at: Option<DateTime<Utc>>,
    pub created_at: DateTime<Utc>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct CreateCapaInput {
    pub origin: String,
    pub clause: i16,
    pub description: String,
    pub course_run_id: Option<Uuid>,
    pub due_on: Option<NaiveDate>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct UpdateCapaInput {
    pub status: Option<String>,
    pub root_cause: Option<String>,
    pub root_cause_5_whys: Option<serde_json::Value>,
    pub corrective_action: Option<String>,
    pub action_plan_json: Option<serde_json::Value>,
    pub owner_name: Option<String>,
    pub due_on: Option<NaiveDate>,
    pub efficacy_check_due_at: Option<NaiveDate>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct VerifyEfficacyInput {
    pub efficacy_result: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct InternalAuditFinding {
    pub id: String,
    pub clause: i16,
    pub requirement: String,
    pub status: String,
    pub notes: String,
    pub evidence_ref: Option<String>,
    pub promoted_capa_id: Option<Uuid>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct InternalAudit {
    pub id: Uuid,
    pub year: i16,
    pub auditor_name: String,
    pub performed_on: Option<NaiveDate>,
    pub findings: serde_json::Value,
    pub status: String,
}

#[derive(Debug, Clone, Deserialize)]
pub struct CreateInternalAuditInput {
    pub year: i16,
    pub auditor_name: String,
    pub performed_on: Option<NaiveDate>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct UpdateInternalAuditInput {
    pub performed_on: Option<NaiveDate>,
    pub findings: Option<serde_json::Value>,
    pub status: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ManagementReview {
    pub id: Uuid,
    pub year: i16,
    pub held_on: Option<NaiveDate>,
    pub inputs: serde_json::Value,
    pub decisions: serde_json::Value,
    pub approved_by: Option<Uuid>,
    pub approved_at: Option<DateTime<Utc>>,
    pub report_key: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct UpdateManagementReviewInput {
    pub held_on: Option<NaiveDate>,
    pub decisions: serde_json::Value,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ReadinessClauseStatus {
    pub clause: u8,
    pub title: String,
    pub score: u8,
    pub max_score: u8,
    pub status: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ReadinessGap {
    pub clause: u8,
    pub severity: String,
    pub message: String,
    pub action_route: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ReadinessReport {
    pub score: u8,
    pub traffic_light: String,
    pub days_until_audit: Option<i64>,
    pub clauses: Vec<ReadinessClauseStatus>,
    pub gaps: Vec<ReadinessGap>,
    pub computed_at: DateTime<Utc>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AuditRoom {
    pub id: Uuid,
    pub auditor_label: Option<String>,
    pub cycle_year: i16,
    pub expires_at: DateTime<Utc>,
    pub revoked_at: Option<DateTime<Utc>>,
    pub created_at: DateTime<Utc>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct CreateAuditRoomInput {
    pub auditor_label: Option<String>,
    pub cycle_year: i16,
    pub expires_in_days: Option<i64>,
    pub pin: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct CreatedAuditRoom {
    pub id: Uuid,
    pub share_url: String,
    pub expires_at: DateTime<Utc>,
}

#[derive(Debug, Clone, Serialize)]
pub struct AuditRoomPublicMeta {
    pub otec_legal_name: String,
    pub cycle_year: i16,
    pub auditor_label: Option<String>,
    pub expires_at: DateTime<Utc>,
    pub pin_required: bool,
}

#[derive(Debug, Clone, Serialize)]
pub struct AuditRoomBundle {
    pub organization: OrganizationProfile,
    pub sgc_documents: Vec<SgcDocument>,
    pub course_runs: Vec<CourseRunDetail>,
    pub relators: Vec<Relator>,
    pub suppliers: Vec<Supplier>,
    pub kpis: KpiSummary,
    pub non_conformities: Vec<NonConformity>,
    pub internal_audits: Vec<InternalAudit>,
    pub management_reviews: Vec<ManagementReview>,
    pub audit_events: Vec<AuditEvent>,
}

// ---------------------------------------------------------------------------
// Zero-Login Magic Tokens (DynamoDB)
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum TokenKind {
    RelatorUpload,
    QrSurvey,
    ClientSurvey,
    AuditRoom,
    DiplomaVerify,
}

impl TokenKind {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::RelatorUpload => "relator_upload",
            Self::QrSurvey => "qr_survey",
            Self::ClientSurvey => "client_survey",
            Self::AuditRoom => "audit_room",
            Self::DiplomaVerify => "diploma_verify",
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TokenRecord {
    pub kind: TokenKind,
    pub organization_id: Uuid,
    pub subject_id: String,
    pub pin_hash: Option<String>,
    pub expires_at: Option<DateTime<Utc>>,
}
