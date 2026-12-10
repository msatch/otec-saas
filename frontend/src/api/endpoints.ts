import { apiData, apiRequest } from './client';
import type {
  AuditRoomSummary,
  Capa,
  Course,
  CourseRun,
  HealthStatus,
  Nch2728Clause,
  Organization,
  PresignRequest,
  PresignResponse,
  Relator,
  SgcDocument,
  Supplier,
  Survey,
} from '@/domain/nch2728';

interface ClausesResponse {
  norm: string;
  clauses: Nch2728Clause[];
}

export const api = {
  health: () => apiRequest<HealthStatus>('/health', { baseUrl: '/api' }),
  clauses: async () => (await apiRequest<ClausesResponse>('/nch2728/clauses')).clauses,
  organizations: () => apiData<Organization[]>('/organizations'),
  courses: () => apiData<Course[]>('/courses'),
  courseRuns: () => apiData<CourseRun[]>('/course-runs'),
  relators: () => apiData<Relator[]>('/relators'),
  suppliers: () => apiData<Supplier[]>('/suppliers'),
  sgcDocuments: () => apiData<SgcDocument[]>('/sgc/documents'),
  surveys: () => apiData<Survey[]>('/surveys'),
  capa: () => apiData<Capa[]>('/capa'),
  auditRoom: () => apiData<AuditRoomSummary>('/audit-room'),
  presignEvidence: (body: PresignRequest) =>
    apiData<PresignResponse>('/evidence/presign', { method: 'POST', body }),
};
