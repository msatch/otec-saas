/**
 * Canonical NCh 2728:2015 domain types & DTOs for Modules 1–5.
 * Matches `specs/00-SDD-CONTRACTS.md` through `specs/05-capa-audit-room.md`.
 */

// ---------------------------------------------------------------------------
// Shared / Envelopes / Primitives
// ---------------------------------------------------------------------------

export type ClauseNumber = 4 | 5 | 6 | 7 | 8 | 9 | 10;

export interface Nch2728Clause {
  number: ClauseNumber;
  title: string;
  description?: string;
}

export const CLAUSE_LABELS: Record<ClauseNumber, string> = {
  4: 'Contexto de la organización',
  5: 'Liderazgo',
  6: 'Planificación',
  7: 'Apoyo',
  8: 'Operación',
  9: 'Evaluación del desempeño',
  10: 'Mejora',
};

export type Modality = 'presencial' | 'sincronico' | 'elearning';

export type Role = 'owner' | 'admin' | 'quality_coordinator' | 'consultant';

export type TrafficLight = 'verde' | 'amarillo' | 'rojo';

export interface PaginationMeta {
  cycle_total?: number;
  complete?: number;
  total: number;
  limit: number;
  offset: number;
}

export interface PaginatedResponse<T> {
  data: T[];
  meta: PaginationMeta;
}

export type PaginationParams = {
  limit?: number;
  offset?: number;
  search?: string;
  status?: string;
  year?: number;
};

export interface OkResponse {
  ok: boolean;
}

export interface HealthStatus {
  status: string;
  database?: string;
  dynamodb?: string;
}

export interface PresignRequest {
  module: string;
  entity_id: string;
  filename: string;
  content_type: string;
  operation?: 'put' | 'get';
}

export interface PresignResponse {
  url: string;
  key: string;
  expires_in_seconds: number;
}

export interface AuditEvent {
  org_id: string;
  actor: string;
  entity_type: string;
  entity_id: string;
  action: string;
  clause: ClauseNumber;
  payload?: Record<string, unknown>;
  created_at: string;
}

// ---------------------------------------------------------------------------
// Module 1: Onboarding, Organization Profile & SGC Lista Maestra (Cl. 4–7)
// ---------------------------------------------------------------------------

export type TeamSize = '1-5' | '6-15' | '16-50' | '50+';

export interface OrganizationSummary {
  id: string;
  slug: string;
  legal_name: string;
  brand_name?: string | null;
  rut: string;
  sence_code?: string | null;
  role?: Role;
  plan?: PlanTier | string;
  plan_status?: PlanStatus | string;
}

export interface OrganizationProfile {
  id: string;
  slug: string;
  legal_name: string;
  brand_name?: string | null;
  rut: string;
  sence_code?: string | null;
  director_name?: string | null;
  logo_key?: string | null;
  director_signature_key?: string | null;
  modalities: Modality[];
  team_size?: TeamSize | string | null;
  uses_franquicia_tributaria: boolean;
  certifying_body?: string | null;
  next_audit_date?: string | null;
  onboarding_completed_at?: string | null;
  role?: Role;
  plan?: PlanTier | string;
  plan_status?: PlanStatus | string;
}

export interface UpdateOrganizationInput {
  brand_name?: string | null;
  director_name?: string | null;
  logo_key?: string | null;
  director_signature_key?: string | null;
  modalities?: Modality[];
  team_size?: TeamSize | string | null;
  uses_franquicia_tributaria?: boolean;
  certifying_body?: string | null;
  next_audit_date?: string | null;
}

export interface CompleteOnboardingInput {
  brand_name?: string | null;
  director_name?: string | null;
  modalities: Modality[];
  team_size: TeamSize | string;
  uses_franquicia_tributaria: boolean;
  certifying_body?: string | null;
  next_audit_date?: string | null;
  logo_key?: string | null;
  director_signature_key?: string | null;
}

export interface CompleteOnboardingResult {
  organization: OrganizationProfile;
  generated_documents: number;
  seeded_objectives: number;
}

export type SgcDocumentStatus = 'draft' | 'approved' | 'obsolete';

export interface SgcDocument {
  id: string;
  organization_id?: string;
  code: string;
  title: string;
  version: number;
  clause: ClauseNumber;
  status: SgcDocumentStatus;
  content_md?: string | null;
  storage_key?: string | null;
  approved_by?: string | null;
  approved_at?: string | null;
  updated_at: string;
}

export interface CreateSgcDocumentInput {
  code: string;
  title: string;
  clause: ClauseNumber;
  content_md?: string | null;
  storage_key?: string | null;
}

export interface UpdateSgcDocumentInput {
  title?: string;
  content_md?: string | null;
  storage_key?: string | null;
}

export interface NewSgcDocumentVersionInput {
  title?: string;
  content_md?: string | null;
  storage_key?: string | null;
}

// ---------------------------------------------------------------------------
// Module 2: Courses, Carpeta del Curso, Participants & Diplomas (Cl. 8)
// ---------------------------------------------------------------------------

export interface Course {
  id: string;
  organization_id?: string;
  name: string;
  sence_code?: string | null;
  modality: Modality;
  duration_hours: number;
  syllabus_key?: string | null;
  objectives?: string | null;
  evaluation_method?: string | null;
  active: boolean;
  created_at?: string;
  updated_at?: string;
}

export interface CreateCourseInput {
  name: string;
  sence_code?: string | null;
  modality: Modality;
  duration_hours: number;
  syllabus_key?: string | null;
  objectives?: string | null;
  evaluation_method?: string | null;
  active?: boolean;
}

export type UpdateCourseInput = Partial<CreateCourseInput>;

export type CourseRunStatus = 'planned' | 'in_progress' | 'active' | 'closed' | 'cancelled';

export interface RelatorWarning {
  code: 'RELATOR_NOT_HABILITADO' | string;
  status: RelatorStatus | string;
  message: string;
}

export interface Clause8Checklist {
  syllabus_linked: boolean;
  relator_habilitado: boolean;
  attendance_attached: boolean;
  grades_recorded: boolean;
  surveys_collected: boolean;
  diplomas_issued: boolean;
  completed_count?: number;
  total_count?: number;
}

export interface CourseRun {
  id: string;
  organization_id?: string;
  course_id: string;
  course_name?: string;
  sence_code?: string | null;
  modality?: Modality;
  relator_id?: string | null;
  relator_name?: string | null;
  relator_status?: RelatorStatus | null;
  client_company?: string | null;
  otic_name?: string | null;
  starts_on: string;
  ends_on?: string | null;
  status: CourseRunStatus;
  attendance_key?: string | null;
  grades_key?: string | null;
  unlock_diploma_on_survey: boolean;
  closed_at?: string | null;
  checklist?: Clause8Checklist;
  relator_warning?: RelatorWarning | null;
}

export interface CreateCourseRunInput {
  course_id: string;
  relator_id?: string | null;
  client_company?: string | null;
  otic_name?: string | null;
  starts_on: string;
  ends_on?: string | null;
  unlock_diploma_on_survey?: boolean;
}

export interface CreateCourseRunResult {
  course_run: CourseRun;
  relator_warning?: RelatorWarning | null;
  participant_survey_url?: string;
  client_survey_url?: string;
}

export interface UpdateCourseRunInput {
  relator_id?: string | null;
  client_company?: string | null;
  otic_name?: string | null;
  starts_on?: string;
  ends_on?: string | null;
  attendance_key?: string | null;
  grades_key?: string | null;
  unlock_diploma_on_survey?: boolean;
  status?: CourseRunStatus;
}

export interface CourseRunDetail {
  diploma_count?: number;
  course_run: CourseRun;
  course: Course;
  relator?: Relator | null;
  relator_warning?: RelatorWarning | null;
  checklist: Clause8Checklist;
  participant_count: number;
  passed_count: number;
  survey_response_count: number;
}

export interface Participant {
  id: string;
  course_run_id: string;
  full_name: string;
  rut: string;
  email?: string | null;
  whatsapp_phone?: string | null;
  attendance_pct?: number | null;
  final_grade?: number | null;
  passed?: boolean | null;
  diploma_code?: string | null;
  survey_completed_at?: string | null;
}

export interface BulkParticipantRow {
  full_name: string;
  rut: string;
  email?: string | null;
  whatsapp_phone?: string | null;
}

export interface BulkParticipantError {
  row: number;
  rut: string;
  error: string;
}

export interface BulkImportParticipantsInput {
  participants: BulkParticipantRow[];
}

export interface BulkImportParticipantsResult {
  imported: number;
  skipped: number;
  errors: BulkParticipantError[];
}

export interface UpdateParticipantInput {
  final_grade?: number | null;
  attendance_pct?: number | null;
  passed?: boolean | null;
}

export interface DiplomaPayload {
  otec_legal_name: string;
  otec_brand_name?: string | null;
  otec_rut: string;
  logo_url?: string | null;
  director_name?: string | null;
  director_signature_url?: string | null;
  course_name: string;
  sence_code?: string | null;
  duration_hours: number;
  starts_on: string;
  ends_on?: string | null;
  participant_name: string;
  participant_rut: string;
  diploma_code: string;
  verify_url: string;
}

export interface DiplomaVerification {
  valid: boolean;
  diploma_code: string;
  participant_name: string;
  participant_rut_masked: string;
  course_name: string;
  sence_code?: string | null;
  duration_hours: number;
  starts_on: string;
  ends_on?: string | null;
  otec_legal_name: string;
  otec_rut: string;
  issued_at: string;
}

// ---------------------------------------------------------------------------
// Module 3: Relators, Self-Service Magic Upload & Critical Suppliers (Cl. 7)
// ---------------------------------------------------------------------------

export type RelatorStatus = 'habilitado' | 'docs_pendientes' | 'evaluacion_vencida';

export type RelatorDocType = 'cv' | 'degrees' | 'contract' | 'reuf';

export interface Relator {
  id: string;
  organization_id?: string;
  full_name: string;
  rut: string;
  email?: string | null;
  whatsapp_phone?: string | null;
  specialties: string[];
  cv_key?: string | null;
  degrees_key?: string | null;
  contract_key?: string | null;
  reuf_key?: string | null;
  last_evaluated_at?: string | null;
  status: RelatorStatus;
}

export interface RelatorDetail extends Relator {
  computed_survey_avg?: number | null;
}

export interface CreateRelatorInput {
  full_name: string;
  rut: string;
  email?: string | null;
  whatsapp_phone?: string | null;
  specialties?: string[];
}

export interface UpdateRelatorInput {
  full_name?: string;
  email?: string | null;
  whatsapp_phone?: string | null;
  specialties?: string[];
  cv_key?: string | null;
  degrees_key?: string | null;
  contract_key?: string | null;
  reuf_key?: string | null;
}

export interface RelatorUploadLinkResult {
  upload_url: string;
  expires_at: string;
}

export interface PublicRelatorUploadInfo {
  otec_legal_name: string;
  full_name: string;
  rut: string;
  email?: string | null;
  whatsapp_phone?: string | null;
  specialties: string[];
  has_cv: boolean;
  has_degrees: boolean;
  has_contract: boolean;
  has_reuf: boolean;
}

export interface PublicRelatorPresignInput {
  doc_type: RelatorDocType;
  filename: string;
  content_type: string;
}

export interface PublicRelatorCompleteInput {
  email?: string | null;
  whatsapp_phone?: string | null;
  specialties?: string[];
  cv_key?: string | null;
  degrees_key?: string | null;
  contract_key?: string | null;
  reuf_key?: string | null;
}

export type SupplierRenewalStatus = 'vigente' | 'por_vencer' | 'vencida';

export interface Supplier {
  id: string;
  organization_id?: string;
  name: string;
  rut: string;
  category?: string | null;
  critical: boolean;
  selection_criteria?: string | null;
  status?: string;
  last_evaluated_at?: string | null;
  last_score?: number | null;
  next_evaluation_on?: string | null;
  renewal_status?: SupplierRenewalStatus;
}

export interface CreateSupplierInput {
  name: string;
  rut: string;
  category?: string | null;
  critical?: boolean;
  selection_criteria?: string | null;
  next_evaluation_on?: string | null;
}

export type UpdateSupplierInput = Partial<CreateSupplierInput>;

export type EvaluationSubjectType = 'relator' | 'supplier';

export interface Evaluation {
  id: string;
  organization_id?: string;
  subject_type: EvaluationSubjectType;
  subject_id: string;
  period_year: number;
  survey_avg?: number | null;
  coordinator_score: number;
  form_json: Record<string, unknown>;
  notes?: string | null;
  evaluated_by?: string | null;
  evaluated_at: string;
}

export interface CreateEvaluationInput {
  period_year: number;
  coordinator_score: number;
  form_json?: Record<string, unknown>;
  notes?: string | null;
}

export interface RelatorEvaluationsResponse {
  evaluations: Evaluation[];
  computed_survey_avg?: number | null;
}

// ---------------------------------------------------------------------------
// Module 4: Surveys, Buzón de Reclamos & Quality KPIs (Cl. 6 & 9)
// ---------------------------------------------------------------------------

export interface SurveyLinksResult {
  participant_survey_url: string;
  participant_whatsapp_url?: string;
  client_survey_url: string;
  expires_at?: string;
}

export type RespondentType = 'participant' | 'corporate_client';

export interface SurveyPublicInfo {
  otec_legal_name: string;
  course_name: string;
  starts_on: string;
  ends_on?: string | null;
  relator_name?: string | null;
  respondent_type: RespondentType;
  unlock_diploma_on_survey: boolean;
}

export interface ParticipantSurveyScores {
  instructor_mastery: number;
  content_relevance: number;
  materials_platform: number;
  logistics: number;
}

export interface ClientSurveyScores {
  overall_quality: number;
  coordination: number;
}

export interface SurveySubmitInput {
  scores: ParticipantSurveyScores | ClientSurveyScores;
  comment?: string | null;
  participant_rut?: string | null;
  participant_email?: string | null;
}

export interface SurveySubmitResult {
  submitted: boolean;
  overall_score: number;
  unlocked_diploma_code?: string | null;
  verify_url?: string | null;
}

export interface PublicComplaintOrgInfo {
  slug: string;
  legal_name: string;
  brand_name?: string | null;
}

export type ComplaintKind = 'reclamo' | 'sugerencia' | 'felicitacion';

export interface SubmitComplaintInput {
  kind: ComplaintKind;
  description: string;
  contact: string;
  course_run_id?: string | null;
}

export interface SubmitComplaintResult {
  ticket_id: string;
  received_at: string;
  sla_due_on: string;
}

export type KpiMetricKey =
  | 'participant_satisfaction'
  | 'client_satisfaction'
  | 'folder_completeness'
  | 'complaint_sla'
  | 'relator_avg_score';

export type QualityObjectiveOperator = 'gte' | 'lte';

export interface QualityObjective {
  id: string;
  organization_id?: string;
  year: number;
  metric_key?: KpiMetricKey | string | null;
  name: string;
  target_value: number;
  operator: QualityObjectiveOperator;
  unit?: string;
}

export interface UpdateQualityObjectiveInput {
  name?: string;
  target_value?: number;
  operator?: QualityObjectiveOperator;
}

export interface KpiItem {
  metric_key: KpiMetricKey | string;
  name: string;
  actual_value: number | null;
  target_value: number;
  operator: QualityObjectiveOperator;
  status: TrafficLight;
}

export interface MonthlyTrendPoint {
  month: string;
  participant_pct: number | null;
  response_count: number;
}

export interface ModalityKpiPoint {
  modality: Modality;
  participant_pct: number | null;
  run_count: number;
}

export interface LowScoreAlert {
  course_run_id: string;
  course_name: string;
  starts_on: string;
  participant_pct: number;
  response_count: number;
}

export interface KpiSummary {
  year: number;
  kpis: KpiItem[];
  monthly_trend: MonthlyTrendPoint[];
  by_modality: ModalityKpiPoint[];
  low_score_alerts: LowScoreAlert[];
}

// ---------------------------------------------------------------------------
// Module 5: CAPA, Internal Audits, Management Reviews & Audit Room (Cl. 4–10)
// ---------------------------------------------------------------------------

export type CapaOrigin = 'complaint' | 'survey' | 'internal_audit' | 'external_audit' | 'other';

export type CapaStatus = 'open' | 'in_progress' | 'pending_efficacy' | 'closed';

export interface CapaActionItem {
  action: string;
  owner: string;
  due_date: string;
  evidence_key?: string | null;
  completed: boolean;
}

export interface NonConformity {
  id: string;
  organization_id?: string;
  origin: CapaOrigin;
  clause: ClauseNumber;
  description: string;
  course_run_id?: string | null;
  status: CapaStatus;
  root_cause_5_whys: string[];
  action_plan_json: CapaActionItem[];
  owner_name?: string | null;
  due_on?: string | null;
  efficacy_check_due_at?: string | null;
  efficacy_result?: string | null;
  efficacy_verified_at?: string | null;
  complainant_contact?: string | null;
  resolved_at?: string | null;
  created_at?: string;
}

export interface CreateCapaInput {
  origin: CapaOrigin;
  clause: ClauseNumber;
  description: string;
  course_run_id?: string | null;
  due_on?: string | null;
}

export interface UpdateCapaInput {
  status?: 'in_progress' | 'pending_efficacy';
  root_cause_5_whys?: string[];
  action_plan_json?: CapaActionItem[];
  owner_name?: string | null;
  due_on?: string | null;
  efficacy_check_due_at?: string | null;
}

export interface VerifyCapaEfficacyInput {
  efficacy_result: string;
}

export type InternalAuditFindingStatus =
  'conforme' | 'nc_menor' | 'nc_mayor' | 'oportunidad_mejora';

export interface InternalAuditFinding {
  id: string;
  clause: ClauseNumber;
  requirement: string;
  status: InternalAuditFindingStatus;
  notes: string;
  evidence_ref?: string | null;
  promoted_capa_id?: string | null;
}

export interface InternalAudit {
  id: string;
  organization_id?: string;
  year: number;
  auditor_name?: string | null;
  performed_on?: string | null;
  scheduled_on?: string | null;
  status: 'planned' | 'in_progress' | 'completed';
  findings: InternalAuditFinding[];
  completed_at?: string | null;
  created_at?: string;
}

export interface CreateInternalAuditInput {
  year: number;
  auditor_name?: string | null;
  performed_on?: string | null;
}

export interface UpdateInternalAuditInput {
  auditor_name?: string | null;
  performed_on?: string | null;
  status?: 'planned' | 'in_progress' | 'completed';
  findings?: InternalAuditFinding[];
}

export interface ManagementReviewDecision {
  topic: string;
  decision: string;
  owner: string;
  due_date: string;
}

export interface ManagementReview {
  id: string;
  organization_id?: string;
  year: number;
  held_on?: string | null;
  inputs: Record<string, unknown>;
  decisions: ManagementReviewDecision[];
  approved_by?: string | null;
  approved_at?: string | null;
  report_key?: string | null;
  created_at?: string;
}

export interface GenerateManagementReviewInput {
  year: number;
}

export interface UpdateManagementReviewInput {
  held_on?: string | null;
  decisions: ManagementReviewDecision[];
}

export interface ReadinessClauseStatus {
  clause: ClauseNumber;
  score: number;
  max_score: number;
  traffic_light: TrafficLight;
}

export interface ReadinessGap {
  clause: ClauseNumber;
  severity: 'high' | 'medium';
  message: string;
  action_route: string;
}

export interface ReadinessReport {
  year: number;
  score: number;
  traffic_light: TrafficLight;
  days_until_audit?: number | null;
  clauses: ReadinessClauseStatus[];
  gaps: ReadinessGap[];
  computed_at: string;
}

export interface AuditRoom {
  id: string;
  organization_id?: string;
  auditor_label: string;
  cycle_year: number;
  expires_at: string;
  revoked_at?: string | null;
  created_at?: string;
}

export interface CreateAuditRoomInput {
  auditor_label: string;
  cycle_year: number;
  expires_in_days?: number;
  pin: string;
}

export interface CreateAuditRoomResult {
  id: string;
  share_url: string;
  expires_at: string;
}

export interface PublicAuditRoomInfo {
  otec_legal_name: string;
  cycle_year: number;
  auditor_label: string;
  expires_at: string;
  pin_required: boolean;
}

export interface UnlockAuditRoomInput {
  pin: string;
}

export interface AuditRoomBundle {
  organization: OrganizationProfile;
  sgc_documents: SgcDocument[];
  course_runs: CourseRunDetail[];
  relators: Relator[];
  suppliers: Supplier[];
  kpi_summary: KpiSummary;
  non_conformities: NonConformity[];
  internal_audits: InternalAudit[];
  management_reviews: ManagementReview[];
  audit_events: AuditEvent[];
}

// ---------------------------------------------------------------------------
// Module 6: Billing & Plan Gating, Consultant Multi-OTEC & Public Lead Magnet
// Matches `specs/06-phase6-gtm-launch.md`
// ---------------------------------------------------------------------------

export type PlanTier = 'trial' | 'base' | 'pro';

export type PlanStatus =
  'trialing' | 'active' | 'past_due' | 'canceled' | 'expired' | 'pending_payment';

export type BillingProvider = 'flow' | 'mercado_pago';

export interface BillingUsage {
  course_runs_used: number;
  course_runs_limit: number | null;
  users_used: number;
  users_limit: number;
}

export interface BillingCapabilities {
  annual_zip_export: boolean;
  custom_diploma_template: boolean;
}

export interface AvailablePlan {
  plan: PlanTier;
  name: string;
  price_uf: number;
  estimated_clp: number;
  max_course_runs: number | null;
  max_users: number;
  annual_zip_export: boolean;
  custom_diploma_template: boolean;
  highlights: string[];
}

export interface BillingEventSummary {
  id: string;
  provider: BillingProvider;
  event_type: string;
  plan?: PlanTier | null;
  amount_uf?: number | null;
  amount_clp?: number | null;
  status: 'processed' | 'ignored' | 'failed';
  received_at: string;
}

export interface BillingInvoiceDetails {
  billing_rut?: string | null;
  billing_legal_name?: string | null;
  billing_address?: string | null;
  billing_city?: string | null;
  billing_municipality?: string | null;
  billing_giro?: string | null;
  billing_email?: string | null;
}

export interface UpdateBillingInvoiceInput {
  billing_rut: string;
  billing_legal_name: string;
  billing_address?: string | null;
  billing_city?: string | null;
  billing_municipality?: string | null;
  billing_giro?: string | null;
  billing_email: string;
}

export interface SubscriptionStatus {
  organization_id: string;
  plan: PlanTier;
  plan_name: string;
  plan_status: PlanStatus;
  price_uf: number;
  uf_clp_rate: number;
  estimated_clp: number;
  billing_provider?: BillingProvider | null;
  invoice_details?: BillingInvoiceDetails;
  trial_starts_at: string;
  trial_ends_at: string;
  trial_days_remaining: number;
  current_period_start?: string | null;
  current_period_end?: string | null;
  is_blocked: boolean;
  usage: BillingUsage;
  capabilities: BillingCapabilities;
  available_plans: AvailablePlan[];
  recurring?: {
    provider_id: string | null;
    state: string;
    amount: number;
    next_charge: string | null;
    link: string | null;
    charges: Array<{
      attempts?: number;
      refunded?: number;
      payment: string | null;
      status: string;
      amount: number;
      due: string;
      paid: string | null;
      folio: string | null;
    }>;
  } | null;
  recent_events: BillingEventSummary[];
}

export interface CreateCheckoutInput {
  plan: 'base' | 'pro';
  provider: BillingProvider;
  return_url?: string;
}

export interface CreateCheckoutResult {
  checkout_id: string;
  provider: BillingProvider;
  plan: 'base' | 'pro';
  amount_uf: number;
  amount_clp: number;
  checkout_url: string;
  expires_at?: string;
}

export interface ConsultantOtecAlert {
  clause: ClauseNumber;
  severity: 'high' | 'medium';
  message: string;
}

export interface ConsultantOtecSummary {
  organization_id: string;
  slug: string;
  legal_name: string;
  brand_name?: string | null;
  rut: string;
  plan: PlanTier;
  plan_status: PlanStatus;
  certifying_body?: string | null;
  next_audit_date?: string | null;
  days_until_audit?: number | null;
  readiness_score: number;
  traffic_light: TrafficLight;
  open_gaps_count: number;
  overdue_capas_count: number;
  pending_relators_count: number;
  incomplete_course_runs_count: number;
  alerts: ConsultantOtecAlert[];
}

export type SelfAssessmentAnswer = 'si' | 'parcial' | 'no';

export interface SelfAssessmentQuestion {
  id: string;
  clause: ClauseNumber;
  weight: number;
  prompt: string;
}

export interface SelfAssessmentQuestionsResponse {
  version: string;
  total_weight: number;
  questions: SelfAssessmentQuestion[];
}

export interface SubmitSelfAssessmentInput {
  otec_name: string;
  rut: string;
  contact_name: string;
  email: string;
  phone?: string | null;
  modalities: Modality[];
  answers: Record<string, SelfAssessmentAnswer>;
  idempotency_key?: string;
}

export interface SelfAssessmentClauseScore {
  clause: ClauseNumber;
  title: string;
  score: number;
  max_score: number;
  pct: number;
  status: TrafficLight;
}

export interface SelfAssessmentGap {
  question_id: string;
  clause: ClauseNumber;
  severity: 'high' | 'medium';
  answer: SelfAssessmentAnswer;
  recommendation: string;
}

export interface SelfAssessmentResult {
  lead_id: string;
  otec_name: string;
  rut: string;
  total_score: number;
  traffic_light: TrafficLight;
  risk_label: string;
  clause_scores: SelfAssessmentClauseScore[];
  gaps: SelfAssessmentGap[];
  report_token: string;
  report_pdf_url: string;
  created_at: string;
}

// ---------------------------------------------------------------------------
// Authentication: Google OAuth 2.0 / OIDC + BFF JWT Session
// ---------------------------------------------------------------------------

export type OnboardingIntent = 'otec_owner' | 'consultant';

export interface AuthenticatedUserProfile {
  id: string;
  email: string;
  full_name?: string | null;
  avatar_url?: string | null;
  hosted_domain?: string | null;
  phone?: string | null;
  onboarding_intent?: OnboardingIntent | null;
  notification_prefs?: Record<string, boolean> | null;
}

export interface UpdateUserProfileInput {
  full_name?: string | null;
  phone?: string | null;
  onboarding_intent?: OnboardingIntent | null;
  notification_prefs?: Record<string, boolean> | null;
}

export type OrganizationRole = 'owner' | 'admin' | 'quality_coordinator' | 'consultant';

export interface TeamMember {
  id: string;
  organization_id: string;
  user_id: string;
  email: string;
  full_name?: string | null;
  avatar_url?: string | null;
  role: OrganizationRole;
  is_pending: boolean;
  created_at: string;
}

export interface TeamOverview {
  members: TeamMember[];
  internal_seats_used: number;
  internal_seats_limit: number;
  consultant_count: number;
  plan: PlanTier;
}

export interface InviteTeamMemberInput {
  email: string;
  role: 'quality_coordinator' | 'admin' | 'consultant';
}

export interface UpdateTeamMemberRoleInput {
  role: 'quality_coordinator' | 'admin' | 'consultant';
}

export interface TransferOwnershipInput {
  target_membership_id: string;
}

export interface AuthNonceResponse {
  nonce: string;
  google_client_id: string;
  dev_auth_enabled: boolean;
}

export interface GoogleLoginInput {
  credential: string;
  g_csrf_token?: string;
}

export interface BootstrapOrganizationInput {
  legal_name: string;
  brand_name?: string | null;
  rut: string;
  sence_code?: string | null;
}

export interface AuthSessionResponse {
  user: AuthenticatedUserProfile;
  organizations: OrganizationSummary[];
  active_organization_id: string | null;
  needs_organization_setup: boolean;
  expires_in_seconds: number;
}
