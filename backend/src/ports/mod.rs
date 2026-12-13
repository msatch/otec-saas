//! Ports: async traits implemented by `adapters` and consumed by `application`.

use std::time::Duration;

use async_trait::async_trait;
use chrono::NaiveDate;
use uuid::Uuid;

use crate::domain::audit::AuditEvent;
use crate::domain::billing::PlanAction;
use crate::domain::entities::{
    AuditRoom, AuthenticatedUserProfile, BillingEventRecord, BillingInvoiceDetails,
    BulkParticipantRow, CompleteOnboardingInput, ConsultantLinkedOrg, Course, CourseRun,
    CourseRunPage, CreateAuditRoomInput, CreateCapaInput, CreateCourseRunInput,
    CreateEvaluationInput, CreateInternalAuditInput, CreateRelatorInput, CreateSgcDocumentInput,
    CreateSupplierInput, Evaluation, InternalAudit, KpiSummary, ListQuery, ManagementReview,
    NewCourse, NewSelfAssessmentLead, NonConformity, Organization, OrganizationProfile,
    Participant, QualityObjective, ReadinessReport, RecordBillingMutation, Relator,
    SelfAssessmentLeadRecord, SgcDocument, SubmitComplaintInput, SubscriptionRecord, Supplier,
    TeamMember, TokenRecord, UpdateBillingInvoiceInput, UpdateCapaInput, UpdateCourseInput,
    UpdateCourseRunInput, UpdateInternalAuditInput, UpdateManagementReviewInput,
    UpdateOrganizationInput, UpdateParticipantInput, UpdateQualityObjectiveInput,
    UpdateRelatorInput, UpdateSgcDocumentInput, UpdateSupplierInput, UpdateUserProfileInput,
};
use crate::domain::jwt::{GoogleIdClaims, GoogleJwks};
use crate::domain::readiness::ReadinessInput;
use crate::domain::tenant::{Role, TenantContext};

/// Infrastructure-agnostic error. Details are logged, never returned to clients.
#[derive(Debug, thiserror::Error)]
pub enum PortError {
    #[error("not found")]
    NotFound,
    #[error("conflict: {0}")]
    Conflict(String),
    #[error("validation: {0}")]
    Validation(String),
    #[error("unauthorized")]
    Unauthorized,
    #[error("forbidden")]
    Forbidden,
    #[error("invalid pin")]
    InvalidPin,
    #[error("token expired")]
    TokenExpired,
    #[error("rate limited")]
    RateLimited,
    #[error("plan limit exceeded: {message}")]
    PlanLimitExceeded {
        message: String,
        details: serde_json::Value,
    },
    #[error("trial expired: {0}")]
    TrialExpired(String),
    #[error("invalid webhook signature")]
    InvalidWebhookSignature,
    #[error("dependency unavailable: {0}")]
    Unavailable(String),
    #[error("internal: {0}")]
    Internal(String),
}

pub type PortResult<T> = Result<T, PortError>;

/// Write-once chronological evidence log (DynamoDB).
#[async_trait]
pub trait AuditEventStore: Send + Sync {
    /// Fails with `Conflict` if the event already exists (immutability).
    async fn append(&self, event: &AuditEvent) -> PortResult<()>;
    /// Newest first.
    async fn list_recent(&self, organization_id: Uuid, limit: i32) -> PortResult<Vec<AuditEvent>>;
    /// Newest first, for one NCh 2728 clause.
    async fn list_by_clause(
        &self,
        organization_id: Uuid,
        clause_ref: u8,
        limit: i32,
    ) -> PortResult<Vec<AuditEvent>>;
}

/// Zero-login tokens, stored by SHA-256 hash only.
#[async_trait]
pub trait TokenStore: Send + Sync {
    async fn put(&self, token_hash: &str, record: &TokenRecord) -> PortResult<()>;
    /// Returns `None` if missing or expired.
    async fn get(&self, token_hash: &str) -> PortResult<Option<TokenRecord>>;
}

/// Sliding-window rate limiter backed by DynamoDB (`RATELIMIT#<scope>#<key>`).
#[async_trait]
pub trait RateLimiter: Send + Sync {
    /// Increments the counter for `(scope, key)` and returns `Ok(())` if within `max_requests`
    /// per window, or `Err(PortError::RateLimited)` if exceeded.
    async fn check_and_increment(
        &self,
        scope: &str,
        key: &str,
        max_requests: u32,
        window_minutes: i64,
    ) -> PortResult<()>;
}

#[async_trait]
pub trait EvidenceStorage: Send + Sync {
    async fn presign_put(
        &self,
        organization_id: Uuid,
        key: &str,
        content_type: &str,
        ttl: Duration,
    ) -> PortResult<String>;
    async fn presign_get(
        &self,
        organization_id: Uuid,
        key: &str,
        ttl: Duration,
    ) -> PortResult<String>;
}

#[async_trait]
pub trait ReadinessCache: Send + Sync {
    async fn get(&self, organization_id: Uuid, year: i32) -> PortResult<Option<ReadinessReport>>;
    async fn put(
        &self,
        organization_id: Uuid,
        year: i32,
        report: &ReadinessReport,
    ) -> PortResult<()>;
    /// Marks cached readiness stale without requiring `dynamodb:DeleteItem`.
    async fn invalidate(&self, organization_id: Uuid, year: i32) -> PortResult<()>;
}

#[async_trait]
pub trait OrganizationRepository: Send + Sync {
    async fn list_accessible(&self, ctx: &TenantContext) -> PortResult<Vec<Organization>>;
    async fn resolve_membership(
        &self,
        user_id: Uuid,
        organization_id: Uuid,
    ) -> PortResult<Option<Role>>;
}

/// Outcome of an atomic DynamoDB idempotency claim (`ConditionExpression: attribute_not_exists(PK)`).
#[derive(Debug, Clone)]
pub enum IdempotencyClaim {
    Claimed,
    AlreadyExists(Option<serde_json::Value>),
}

/// DynamoDB-backed idempotency store (`PK=IDEM#<scope>#<key>`, `SK=META`, TTL `expires_at`).
#[async_trait]
pub trait IdempotencyStore: Send + Sync {
    async fn try_claim(
        &self,
        scope: &str,
        key: &str,
        payload: &serde_json::Value,
        ttl_seconds: i64,
    ) -> PortResult<IdempotencyClaim>;
}

/// Plan gating port injected into operational write services.
#[async_trait]
pub trait PlanGate: Send + Sync {
    async fn check(&self, ctx: &TenantContext, action: PlanAction) -> PortResult<()>;
}

#[async_trait]
pub trait CourseRepository: Send + Sync {
    async fn list(&self, ctx: &TenantContext) -> PortResult<Vec<Course>>;
    async fn create(&self, ctx: &TenantContext, new: &NewCourse) -> PortResult<Course>;
}

/// Module 1: Organization profile, Onboarding & SGC Lista Maestra.
#[async_trait]
pub trait SgcRepository: Send + Sync {
    async fn get_current_organization(
        &self,
        ctx: &TenantContext,
    ) -> PortResult<OrganizationProfile>;
    async fn update_organization(
        &self,
        ctx: &TenantContext,
        input: &UpdateOrganizationInput,
    ) -> PortResult<OrganizationProfile>;
    async fn complete_onboarding(
        &self,
        ctx: &TenantContext,
        input: &CompleteOnboardingInput,
    ) -> PortResult<(OrganizationProfile, usize, usize)>;
    async fn list_documents(
        &self,
        ctx: &TenantContext,
        clause: Option<i16>,
        status: Option<&str>,
        latest_only: bool,
    ) -> PortResult<Vec<SgcDocument>>;
    async fn create_document(
        &self,
        ctx: &TenantContext,
        input: &CreateSgcDocumentInput,
    ) -> PortResult<SgcDocument>;
    async fn update_document(
        &self,
        ctx: &TenantContext,
        doc_id: Uuid,
        input: &UpdateSgcDocumentInput,
    ) -> PortResult<SgcDocument>;
    async fn approve_document(&self, ctx: &TenantContext, doc_id: Uuid) -> PortResult<SgcDocument>;
    async fn new_document_version(
        &self,
        ctx: &TenantContext,
        doc_id: Uuid,
        input: &UpdateSgcDocumentInput,
    ) -> PortResult<SgcDocument>;
}

/// Module 2: Course Catalog, Carpeta del Curso, Participants & Diplomas.
#[async_trait]
pub trait CourseOpsRepository: Send + Sync {
    async fn update_course(
        &self,
        ctx: &TenantContext,
        course_id: Uuid,
        input: &UpdateCourseInput,
    ) -> PortResult<Course>;
    async fn list_runs(&self, ctx: &TenantContext, query: &ListQuery) -> PortResult<CourseRunPage>;
    async fn create_run(
        &self,
        ctx: &TenantContext,
        input: &CreateCourseRunInput,
        survey_token_hash: &str,
        client_survey_token_hash: &str,
    ) -> PortResult<CourseRun>;
    async fn get_run(&self, ctx: &TenantContext, run_id: Uuid) -> PortResult<CourseRun>;
    async fn update_run(
        &self,
        ctx: &TenantContext,
        run_id: Uuid,
        input: &UpdateCourseRunInput,
    ) -> PortResult<CourseRun>;
    async fn close_run(&self, ctx: &TenantContext, run_id: Uuid) -> PortResult<CourseRun>;
    async fn list_participants(
        &self,
        ctx: &TenantContext,
        run_id: Uuid,
    ) -> PortResult<Vec<Participant>>;
    async fn bulk_insert_participants(
        &self,
        ctx: &TenantContext,
        run_id: Uuid,
        rows: &[BulkParticipantRow],
    ) -> PortResult<(usize, usize)>;
    async fn update_participant(
        &self,
        ctx: &TenantContext,
        run_id: Uuid,
        participant_id: Uuid,
        input: &UpdateParticipantInput,
    ) -> PortResult<Participant>;
    async fn assign_diploma_code(
        &self,
        ctx: &TenantContext,
        participant_id: Uuid,
        diploma_code: &str,
    ) -> PortResult<Participant>;
}

/// Module 3: Relator Competency Hub & Critical Suppliers.
#[async_trait]
pub trait RelatorSupplierRepository: Send + Sync {
    async fn list_relators(&self, ctx: &TenantContext) -> PortResult<Vec<Relator>>;
    async fn get_relator(&self, ctx: &TenantContext, relator_id: Uuid) -> PortResult<Relator>;
    async fn create_relator(
        &self,
        ctx: &TenantContext,
        input: &CreateRelatorInput,
    ) -> PortResult<Relator>;
    async fn update_relator(
        &self,
        ctx: &TenantContext,
        relator_id: Uuid,
        input: &UpdateRelatorInput,
    ) -> PortResult<Relator>;
    async fn list_evaluations(
        &self,
        ctx: &TenantContext,
        subject_type: &str,
        subject_id: Uuid,
    ) -> PortResult<Vec<Evaluation>>;
    async fn create_evaluation(
        &self,
        ctx: &TenantContext,
        subject_type: &str,
        subject_id: Uuid,
        input: &CreateEvaluationInput,
    ) -> PortResult<Evaluation>;
    async fn list_suppliers(&self, ctx: &TenantContext) -> PortResult<Vec<Supplier>>;
    async fn create_supplier(
        &self,
        ctx: &TenantContext,
        input: &CreateSupplierInput,
    ) -> PortResult<Supplier>;
    async fn update_supplier(
        &self,
        ctx: &TenantContext,
        supplier_id: Uuid,
        input: &UpdateSupplierInput,
    ) -> PortResult<Supplier>;
}

pub struct RecordSurveyInput<'a> {
    pub organization_id: Uuid,
    pub course_run_id: Uuid,
    pub respondent_type: &'a str,
    pub overall_score: i16,
    pub relator_score: Option<i16>,
    pub scores_json: &'a serde_json::Value,
    pub comment: Option<&'a str>,
}

/// Module 4: Surveys, Public Complaints & Quality KPIs.
#[async_trait]
pub trait SurveyKpiRepository: Send + Sync {
    async fn record_survey_response(&self, input: &RecordSurveyInput<'_>) -> PortResult<Uuid>;
    async fn record_public_complaint(
        &self,
        org_slug: &str,
        input: &SubmitComplaintInput,
        due_on: NaiveDate,
    ) -> PortResult<(Uuid, Uuid)>;
    async fn kpi_summary(&self, ctx: &TenantContext, year: i16) -> PortResult<KpiSummary>;
    async fn list_objectives(
        &self,
        ctx: &TenantContext,
        year: i16,
    ) -> PortResult<Vec<QualityObjective>>;
    async fn update_objective(
        &self,
        ctx: &TenantContext,
        objective_id: Uuid,
        input: &UpdateQualityObjectiveInput,
    ) -> PortResult<QualityObjective>;
}

/// Module 5: CAPA, Internal Audits, Management Reviews & Audit Rooms.
#[async_trait]
pub trait CapaAuditRepository: Send + Sync {
    async fn list_capas(
        &self,
        ctx: &TenantContext,
        query: &ListQuery,
    ) -> PortResult<Vec<NonConformity>>;
    async fn create_capa(
        &self,
        ctx: &TenantContext,
        input: &CreateCapaInput,
    ) -> PortResult<NonConformity>;
    async fn update_capa(
        &self,
        ctx: &TenantContext,
        capa_id: Uuid,
        input: &UpdateCapaInput,
    ) -> PortResult<NonConformity>;
    async fn verify_capa_efficacy(
        &self,
        ctx: &TenantContext,
        capa_id: Uuid,
        efficacy_result: &str,
    ) -> PortResult<NonConformity>;
    async fn list_internal_audits(&self, ctx: &TenantContext) -> PortResult<Vec<InternalAudit>>;
    async fn create_internal_audit(
        &self,
        ctx: &TenantContext,
        input: &CreateInternalAuditInput,
    ) -> PortResult<InternalAudit>;
    async fn update_internal_audit(
        &self,
        ctx: &TenantContext,
        audit_id: Uuid,
        input: &UpdateInternalAuditInput,
    ) -> PortResult<InternalAudit>;
    async fn list_management_reviews(
        &self,
        ctx: &TenantContext,
    ) -> PortResult<Vec<ManagementReview>>;
    async fn upsert_management_review(
        &self,
        ctx: &TenantContext,
        year: i16,
        inputs: &serde_json::Value,
    ) -> PortResult<ManagementReview>;
    async fn update_management_review(
        &self,
        ctx: &TenantContext,
        review_id: Uuid,
        input: &UpdateManagementReviewInput,
    ) -> PortResult<ManagementReview>;
    async fn approve_management_review(
        &self,
        ctx: &TenantContext,
        review_id: Uuid,
    ) -> PortResult<ManagementReview>;
    async fn list_audit_rooms(&self, ctx: &TenantContext) -> PortResult<Vec<AuditRoom>>;
    async fn create_audit_room(
        &self,
        ctx: &TenantContext,
        input: &CreateAuditRoomInput,
        token_hash: &str,
        pin_hash: &str,
    ) -> PortResult<AuditRoom>;
    async fn revoke_audit_room(&self, ctx: &TenantContext, room_id: Uuid) -> PortResult<()>;
}

/// Phase 6: Billing & Subscription persistence (RLS-protected).
#[async_trait]
pub trait BillingRepository: Send + Sync {
    async fn get_subscription_record(&self, ctx: &TenantContext) -> PortResult<SubscriptionRecord>;
    async fn count_course_runs_for_plan(
        &self,
        ctx: &TenantContext,
        plan: &str,
        year: i16,
    ) -> PortResult<i64>;
    async fn count_users(&self, ctx: &TenantContext) -> PortResult<i64>;
    async fn list_recent_events(
        &self,
        ctx: &TenantContext,
        limit: i64,
    ) -> PortResult<Vec<BillingEventRecord>>;
    /// Applies a signed webhook event in an org-scoped RLS transaction.
    /// Returns `Ok(true)` if newly inserted/applied, or `Ok(false)` on duplicate `(provider, external_event_id)`.
    async fn apply_webhook_event(&self, mutation: &RecordBillingMutation) -> PortResult<bool>;
    async fn update_billing_invoice_details(
        &self,
        ctx: &TenantContext,
        input: &UpdateBillingInvoiceInput,
    ) -> PortResult<BillingInvoiceDetails>;
}

/// Phase 6: Consultant Multi-OTEC Portfolio queries (strictly membership-scoped + per-org RLS).
#[async_trait]
pub trait ConsultantRepository: Send + Sync {
    async fn list_consultant_linked_orgs(
        &self,
        user_id: Uuid,
    ) -> PortResult<Vec<ConsultantLinkedOrg>>;
    async fn load_org_readiness_for_consultant(
        &self,
        user_id: Uuid,
        organization_id: Uuid,
        year: i16,
    ) -> PortResult<ReadinessInput>;
}

/// Phase 6: Public pre-signup lead magnet persistence (`self_assessment_leads`, global non-tenant).
#[async_trait]
pub trait SelfAssessmentRepository: Send + Sync {
    async fn find_by_idempotency_key(
        &self,
        idempotency_key: &str,
    ) -> PortResult<Option<SelfAssessmentLeadRecord>>;
    async fn insert_lead(
        &self,
        lead: &NewSelfAssessmentLead,
    ) -> PortResult<SelfAssessmentLeadRecord>;
    async fn find_by_report_token_hash(
        &self,
        report_token_hash: &str,
    ) -> PortResult<Option<SelfAssessmentLeadRecord>>;
}

/// Snapshot of expiring/overdue NCh 2728 items for one OTEC (computed in isolated RLS tx).
#[derive(Debug, Clone)]
pub struct OrgReminderSnapshot {
    pub organization_id: Uuid,
    pub legal_name: String,
    pub pending_relators: i64,
    pub expiring_suppliers: i64,
    pub due_capa_efficacy: i64,
    pub overdue_capas: i64,
    pub next_audit_date: Option<NaiveDate>,
}

/// Scheduled EventBridge daily reminders repository.
#[async_trait]
pub trait ReminderRepository: Send + Sync {
    async fn list_active_organization_ids(&self) -> PortResult<Vec<Uuid>>;
    async fn load_org_reminder_snapshot(
        &self,
        organization_id: Uuid,
        today: NaiveDate,
    ) -> PortResult<OrgReminderSnapshot>;
}

/// Fetches and caches Google's public OAuth 2.0 / OIDC JWK Set (`https://www.googleapis.com/oauth2/v3/certs`).
#[async_trait]
pub trait GoogleJwksProvider: Send + Sync {
    async fn fetch_jwks(&self, force_refresh: bool) -> PortResult<GoogleJwks>;
}

/// PostgreSQL persistence for Google OAuth 2.0 users, auto-linked memberships, and trial OTEC creation.
#[async_trait]
pub trait AuthRepository: Send + Sync {
    async fn authenticate_google_user(
        &self,
        claims: &GoogleIdClaims,
    ) -> PortResult<AuthenticatedUserProfile>;
    async fn get_user_by_id(&self, user_id: Uuid) -> PortResult<Option<AuthenticatedUserProfile>>;
    async fn update_user_profile(
        &self,
        user_id: Uuid,
        input: &UpdateUserProfileInput,
    ) -> PortResult<AuthenticatedUserProfile>;
    async fn list_user_organizations(&self, user_id: Uuid) -> PortResult<Vec<Organization>>;
    async fn bootstrap_organization(
        &self,
        user_id: Uuid,
        slug: &str,
        legal_name: &str,
        brand_name: Option<&str>,
        rut: &str,
        sence_code: Option<&str>,
    ) -> PortResult<Organization>;
}

/// PostgreSQL persistence for per-OTEC team memberships, invites, and ownership transfer (RLS).
#[async_trait]
pub trait TeamRepository: Send + Sync {
    async fn list_members(&self, ctx: &TenantContext) -> PortResult<Vec<TeamMember>>;
    async fn invite_member(
        &self,
        ctx: &TenantContext,
        email: &str,
        role: &str,
    ) -> PortResult<TeamMember>;
    async fn update_member_role(
        &self,
        ctx: &TenantContext,
        membership_id: Uuid,
        role: &str,
    ) -> PortResult<TeamMember>;
    async fn remove_member(&self, ctx: &TenantContext, membership_id: Uuid) -> PortResult<()>;
    async fn transfer_ownership(
        &self,
        ctx: &TenantContext,
        target_membership_id: Uuid,
    ) -> PortResult<()>;
}
