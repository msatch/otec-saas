import { API_PUBLIC_BASE_URL, apiBlob, apiData, apiPaginated, apiPublicData, apiRequest } from './client';
import type {
  AuditRoom,
  AuditRoomBundle,
  AuthNonceResponse,
  AuthSessionResponse,
  BillingInvoiceDetails,
  BootstrapOrganizationInput,
  BulkImportParticipantsInput,
  BulkImportParticipantsResult,
  ClauseNumber,
  CompleteOnboardingInput,
  CompleteOnboardingResult,
  ConsultantOtecSummary,
  Course,
  CourseRun,
  CourseRunDetail,
  CreateAuditRoomInput,
  CreateAuditRoomResult,
  CreateCapaInput,
  CreateCheckoutInput,
  CreateCheckoutResult,
  CreateCourseInput,
  CreateCourseRunInput,
  CreateCourseRunResult,
  CreateEvaluationInput,
  CreateInternalAuditInput,
  CreateRelatorInput,
  CreateSgcDocumentInput,
  CreateSupplierInput,
  DiplomaPayload,
  DiplomaVerification,
  Evaluation,
  GenerateManagementReviewInput,
  GoogleLoginInput,
  HealthStatus,
  InternalAudit,
  InviteTeamMemberInput,
  KpiSummary,
  ManagementReview,
  Modality,
  Nch2728Clause,
  NewSgcDocumentVersionInput,
  NonConformity,
  OkResponse,
  OrganizationProfile,
  OrganizationSummary,
  PaginationParams,
  Participant,
  PresignRequest,
  PresignResponse,
  PublicAuditRoomInfo,
  PublicComplaintOrgInfo,
  PublicRelatorCompleteInput,
  PublicRelatorPresignInput,
  PublicRelatorUploadInfo,
  QualityObjective,
  ReadinessReport,
  Relator,
  RelatorDetail,
  RelatorEvaluationsResponse,
  RelatorUploadLinkResult,
  SelfAssessmentQuestionsResponse,
  SelfAssessmentResult,
  SgcDocument,
  SgcDocumentStatus,
  SubmitComplaintInput,
  SubmitComplaintResult,
  SubmitSelfAssessmentInput,
  SubscriptionStatus,
  Supplier,
  SurveyLinksResult,
  SurveyPublicInfo,
  SurveySubmitInput,
  SurveySubmitResult,
  TeamMember,
  TeamOverview,
  TrafficLight,
  TransferOwnershipInput,
  UnlockAuditRoomInput,
  UpdateBillingInvoiceInput,
  UpdateCapaInput,
  UpdateCourseInput,
  UpdateCourseRunInput,
  UpdateInternalAuditInput,
  UpdateManagementReviewInput,
  UpdateOrganizationInput,
  UpdateParticipantInput,
  UpdateQualityObjectiveInput,
  UpdateRelatorInput,
  UpdateSgcDocumentInput,
  UpdateSupplierInput,
  UpdateTeamMemberRoleInput,
  UpdateUserProfileInput,
  VerifyCapaEfficacyInput,
} from '@/domain/nch2728';

interface ClausesResponse {
  norm: string;
  clauses: Nch2728Clause[];
}

export const api = {
  // -------------------------------------------------------------------------
  // System, Auth (Google OAuth 2.0 / OIDC + BFF JWT) & Evidence Presign
  // -------------------------------------------------------------------------
  health: () => apiRequest<HealthStatus>('/health', { baseUrl: '/api' }),
  clauses: async () => (await apiRequest<ClausesResponse>('/nch2728/clauses')).clauses,
  authIssueNonce: () => apiData<AuthNonceResponse>('/auth/nonce', { method: 'POST' }),
  authGoogleLogin: (body: GoogleLoginInput) =>
    apiData<AuthSessionResponse>('/auth/google', { method: 'POST', body }),
  authRefresh: () => apiData<AuthSessionResponse>('/auth/refresh', { method: 'POST' }),
  authLogout: () => apiData<OkResponse>('/auth/logout', { method: 'POST' }),
  authMe: () => apiData<AuthSessionResponse>('/auth/me'),
  updateProfile: (body: UpdateUserProfileInput) =>
    apiData<AuthSessionResponse>('/profile', { method: 'PATCH', body }),
  authBootstrapOrganization: (body: BootstrapOrganizationInput) =>
    apiData<AuthSessionResponse>('/auth/bootstrap-organization', { method: 'POST', body }),
  presignEvidence: (body: PresignRequest) =>
    apiData<PresignResponse>('/evidence/presign', { method: 'POST', body }),

  // -------------------------------------------------------------------------
  // Module 1: Organization, Onboarding & SGC Lista Maestra (Cl. 4–7)
  // -------------------------------------------------------------------------
  organizations: () => apiData<OrganizationSummary[]>('/organizations'),
  getCurrentOrganization: () => apiData<OrganizationProfile>('/organizations/current'),
  updateCurrentOrganization: (body: UpdateOrganizationInput) =>
    apiData<OrganizationProfile>('/organizations/current', { method: 'PUT', body }),
  completeOnboarding: (body: CompleteOnboardingInput) =>
    apiData<CompleteOnboardingResult>('/onboarding/complete', { method: 'POST', body }),

  listSgcDocuments: (
    params?: PaginationParams & {
      clause?: ClauseNumber;
      status?: SgcDocumentStatus;
      latest_only?: boolean;
    },
  ) => apiPaginated<SgcDocument>('/sgc/documents', { query: params }),
  createSgcDocument: (body: CreateSgcDocumentInput) =>
    apiData<SgcDocument>('/sgc/documents', { method: 'POST', body }),
  updateSgcDocument: (id: string, body: UpdateSgcDocumentInput) =>
    apiData<SgcDocument>(`/sgc/documents/${id}`, { method: 'PUT', body }),
  approveSgcDocument: (id: string) =>
    apiData<SgcDocument>(`/sgc/documents/${id}/approve`, { method: 'POST' }),
  newSgcDocumentVersion: (id: string, body?: NewSgcDocumentVersionInput) =>
    apiData<SgcDocument>(`/sgc/documents/${id}/new-version`, { method: 'POST', body }),

  // -------------------------------------------------------------------------
  // Module 2: Courses, Carpeta del Curso, Participants & Diplomas (Cl. 8)
  // -------------------------------------------------------------------------
  listCourses: (params?: PaginationParams & { active?: boolean; modality?: Modality }) =>
    apiPaginated<Course>('/courses', { query: params }),
  createCourse: (body: CreateCourseInput) =>
    apiData<Course>('/courses', { method: 'POST', body }),
  updateCourse: (id: string, body: UpdateCourseInput) =>
    apiData<Course>(`/courses/${id}`, { method: 'PUT', body }),

  listCourseRuns: (params?: PaginationParams & { course_id?: string; incomplete?: boolean }) =>
    apiPaginated<CourseRun>('/course-runs', { query: params }),
  createCourseRun: (body: CreateCourseRunInput) =>
    apiData<CreateCourseRunResult>('/course-runs', { method: 'POST', body }),
  getCourseRun: (id: string) => apiData<CourseRunDetail>(`/course-runs/${id}`),
  updateCourseRun: (id: string, body: UpdateCourseRunInput) =>
    apiData<CourseRun>(`/course-runs/${id}`, { method: 'PUT', body }),
  closeCourseRun: (id: string) =>
    apiData<CourseRun>(`/course-runs/${id}/close`, { method: 'POST' }),

  listParticipants: (runId: string, params?: PaginationParams) =>
    apiPaginated<Participant>(`/course-runs/${runId}/participants`, { query: params }),
  bulkImportParticipants: (runId: string, body: BulkImportParticipantsInput) =>
    apiData<BulkImportParticipantsResult>(`/course-runs/${runId}/participants/bulk`, {
      method: 'POST',
      body,
    }),
  updateParticipant: (runId: string, participantId: string, body: UpdateParticipantInput) =>
    apiData<Participant>(`/course-runs/${runId}/participants/${participantId}`, {
      method: 'PUT',
      body,
    }),
  issueDiplomas: (runId: string) =>
    apiData<DiplomaPayload[]>(`/course-runs/${runId}/diplomas`, { method: 'POST' }),
  generateSurveyLinks: (runId: string) =>
    apiData<SurveyLinksResult>(`/course-runs/${runId}/survey-links`, { method: 'POST' }),

  // -------------------------------------------------------------------------
  // Module 3: Relators & Critical Suppliers (Cl. 7)
  // -------------------------------------------------------------------------
  listRelators: (params?: PaginationParams) =>
    apiPaginated<Relator>('/relators', { query: params }),
  createRelator: (body: CreateRelatorInput) =>
    apiData<Relator>('/relators', { method: 'POST', body }),
  getRelator: (id: string) => apiData<RelatorDetail>(`/relators/${id}`),
  updateRelator: (id: string, body: UpdateRelatorInput) =>
    apiData<Relator>(`/relators/${id}`, { method: 'PUT', body }),
  createRelatorUploadLink: (id: string) =>
    apiData<RelatorUploadLinkResult>(`/relators/${id}/upload-link`, { method: 'POST' }),
  listRelatorEvaluations: (id: string) =>
    apiData<RelatorEvaluationsResponse>(`/relators/${id}/evaluations`),
  createRelatorEvaluation: (id: string, body: CreateEvaluationInput) =>
    apiData<Evaluation>(`/relators/${id}/evaluations`, { method: 'POST', body }),

  listSuppliers: (params?: PaginationParams) =>
    apiPaginated<Supplier>('/suppliers', { query: params }),
  createSupplier: (body: CreateSupplierInput) =>
    apiData<Supplier>('/suppliers', { method: 'POST', body }),
  updateSupplier: (id: string, body: UpdateSupplierInput) =>
    apiData<Supplier>(`/suppliers/${id}`, { method: 'PUT', body }),
  listSupplierEvaluations: (id: string) =>
    apiPaginated<Evaluation>(`/suppliers/${id}/evaluations`),
  createSupplierEvaluation: (id: string, body: CreateEvaluationInput) =>
    apiData<Evaluation>(`/suppliers/${id}/evaluations`, { method: 'POST', body }),

  // -------------------------------------------------------------------------
  // Module 4: Quality Objectives & KPIs (Cl. 6 & 9)
  // -------------------------------------------------------------------------
  getKpiSummary: (year?: number) =>
    apiData<KpiSummary>('/kpis/summary', { query: { year } }),
  listQualityObjectives: (year?: number) =>
    apiPaginated<QualityObjective>('/quality-objectives', { query: { year } }),
  updateQualityObjective: (id: string, body: UpdateQualityObjectiveInput) =>
    apiData<QualityObjective>(`/quality-objectives/${id}`, { method: 'PUT', body }),

  // -------------------------------------------------------------------------
  // Module 5: CAPA, Internal Audits, Management Reviews & Audit Room (Cl. 4–10)
  // -------------------------------------------------------------------------
  listCapa: (params?: PaginationParams & { origin?: string; clause?: ClauseNumber }) =>
    apiPaginated<NonConformity>('/capa', { query: params }),
  createCapa: (body: CreateCapaInput) =>
    apiData<NonConformity>('/capa', { method: 'POST', body }),
  updateCapa: (id: string, body: UpdateCapaInput) =>
    apiData<NonConformity>(`/capa/${id}`, { method: 'PUT', body }),
  verifyCapaEfficacy: (id: string, body: VerifyCapaEfficacyInput) =>
    apiData<NonConformity>(`/capa/${id}/verify-efficacy`, { method: 'POST', body }),

  listInternalAudits: (params?: PaginationParams) =>
    apiPaginated<InternalAudit>('/internal-audits', { query: params }),
  createInternalAudit: (body: CreateInternalAuditInput) =>
    apiData<InternalAudit>('/internal-audits', { method: 'POST', body }),
  updateInternalAudit: (id: string, body: UpdateInternalAuditInput) =>
    apiData<InternalAudit>(`/internal-audits/${id}`, { method: 'PUT', body }),
  promoteFindingToCapa: (auditId: string, findingId: string) =>
    apiData<NonConformity>(
      `/internal-audits/${auditId}/findings/${findingId}/promote-capa`,
      { method: 'POST' },
    ),

  listManagementReviews: (params?: PaginationParams) =>
    apiPaginated<ManagementReview>('/management-reviews', { query: params }),
  generateManagementReview: (body: GenerateManagementReviewInput) =>
    apiData<ManagementReview>('/management-reviews/generate', { method: 'POST', body }),
  updateManagementReview: (id: string, body: UpdateManagementReviewInput) =>
    apiData<ManagementReview>(`/management-reviews/${id}`, { method: 'PUT', body }),
  approveManagementReview: (id: string) =>
    apiData<ManagementReview>(`/management-reviews/${id}/approve`, { method: 'POST' }),

  getReadiness: (year?: number) =>
    apiData<ReadinessReport>('/readiness', { query: { year } }),

  listAuditRooms: () => apiPaginated<AuditRoom>('/audit-room'),
  createAuditRoom: (body: CreateAuditRoomInput) =>
    apiData<CreateAuditRoomResult>('/audit-room', { method: 'POST', body }),
  revokeAuditRoom: (id: string) =>
    apiData<OkResponse>(`/audit-room/${id}/revoke`, { method: 'POST' }),
  exportAnnualAuditZip: (year: number) => apiBlob('/audit/export', { query: { year } }),

  // -------------------------------------------------------------------------
  // Public Zero-Login Routes (`/api/public/*`)
  // -------------------------------------------------------------------------
  publicVerifyDiploma: (diplomaCode: string) =>
    apiPublicData<DiplomaVerification>(`/verify/${encodeURIComponent(diplomaCode)}`),

  publicGetRelatorUpload: (token: string) =>
    apiPublicData<PublicRelatorUploadInfo>(`/relator-upload/${encodeURIComponent(token)}`),
  publicPresignRelatorUpload: (token: string, body: PublicRelatorPresignInput) =>
    apiPublicData<PresignResponse>(`/relator-upload/${encodeURIComponent(token)}/presign`, {
      method: 'POST',
      body,
    }),
  publicCompleteRelatorUpload: (token: string, body: PublicRelatorCompleteInput) =>
    apiPublicData<OkResponse>(`/relator-upload/${encodeURIComponent(token)}/complete`, {
      method: 'POST',
      body,
    }),

  publicGetSurvey: (token: string) =>
    apiPublicData<SurveyPublicInfo>(`/surveys/${encodeURIComponent(token)}`),
  publicSubmitSurvey: (token: string, body: SurveySubmitInput) =>
    apiPublicData<SurveySubmitResult>(`/surveys/${encodeURIComponent(token)}`, {
      method: 'POST',
      body,
    }),

  publicGetComplaintOrg: (orgSlug: string) =>
    apiPublicData<PublicComplaintOrgInfo>(`/complaints/${encodeURIComponent(orgSlug)}`),
  publicSubmitComplaint: (orgSlug: string, body: SubmitComplaintInput) =>
    apiPublicData<SubmitComplaintResult>(`/complaints/${encodeURIComponent(orgSlug)}`, {
      method: 'POST',
      body,
    }),

  publicGetAuditRoom: (token: string) =>
    apiPublicData<PublicAuditRoomInfo>(`/audit-room/${encodeURIComponent(token)}`),
  publicUnlockAuditRoom: (token: string, body: UnlockAuditRoomInput) =>
    apiPublicData<AuditRoomBundle>(`/audit-room/${encodeURIComponent(token)}/unlock`, {
      method: 'POST',
      body,
    }),

  // -------------------------------------------------------------------------
  // Module 6: Billing & Plan Gating, Consultant Multi-OTEC & Lead Magnet
  // -------------------------------------------------------------------------
  getSubscription: () => apiData<SubscriptionStatus>('/billing/subscription'),
  createBillingCheckout: (body: CreateCheckoutInput) =>
    apiData<CreateCheckoutResult>('/billing/checkout', { method: 'POST', body }),
  updateBillingInvoiceDetails: (body: UpdateBillingInvoiceInput) =>
    apiData<BillingInvoiceDetails>('/billing/invoice-details', { method: 'PATCH', body }),

  // Team & Memberships (per-OTEC RBAC & Ownership Transfer)
  listTeam: () => apiData<TeamOverview>('/team'),
  inviteTeamMember: (body: InviteTeamMemberInput) =>
    apiData<TeamMember>('/team/invite', { method: 'POST', body }),
  updateTeamMemberRole: (membershipId: string, body: UpdateTeamMemberRoleInput) =>
    apiData<TeamMember>(`/team/${membershipId}`, { method: 'PATCH', body }),
  removeTeamMember: (membershipId: string) =>
    apiRequest<void>(`/team/${membershipId}`, { method: 'DELETE' }),
  transferOwnership: (body: TransferOwnershipInput) =>
    apiData<OkResponse>('/team/transfer-ownership', { method: 'POST', body }),

  listConsultantOrganizations: (
    params?: PaginationParams & { traffic_light?: TrafficLight },
  ) => apiPaginated<ConsultantOtecSummary>('/consultant/organizations', { query: params }),

  publicGetSelfAssessmentQuestions: () =>
    apiPublicData<SelfAssessmentQuestionsResponse>('/self-assessment/questions'),
  publicSubmitSelfAssessment: (body: SubmitSelfAssessmentInput) =>
    apiPublicData<SelfAssessmentResult>('/self-assessment', { method: 'POST', body }),
  getSelfAssessmentReportPdfUrl: (reportPdfUrlOrToken: string) => {
    if (/^https?:\/\//i.test(reportPdfUrlOrToken) || reportPdfUrlOrToken.startsWith('/')) {
      return reportPdfUrlOrToken;
    }
    return `${API_PUBLIC_BASE_URL}/self-assessment/${encodeURIComponent(reportPdfUrlOrToken)}/report.pdf`;
  },
};
