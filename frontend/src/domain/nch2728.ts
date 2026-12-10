/** NCh 2728:2015 domain types. TODO: align field names with backend/ once schema lands. */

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

export type Role = 'owner' | 'admin' | 'coordinator' | 'quality' | 'consultant' | 'auditor_readonly';

export type TrafficLight = 'verde' | 'amarillo' | 'rojo';

export interface Organization {
  id: string;
  name: string;
  slug: string;
  rut: string;
}

export interface Course {
  id: string;
  organization_id: string;
  name: string;
  codigo_sence?: string | null;
  modality: Modality;
}

export interface CourseRun {
  id: string;
  organization_id: string;
  course_id: string;
  starts_on: string;
  ends_on?: string | null;
  status: 'planificado' | 'en_curso' | 'cerrado';
}

export interface Relator {
  id: string;
  organization_id: string;
  full_name: string;
  rut: string;
  email?: string | null;
}

export interface Supplier {
  id: string;
  organization_id: string;
  name: string;
  rut: string;
}

export interface SgcDocument {
  id: string;
  organization_id: string;
  code: string;
  title: string;
  version: number;
  clause: ClauseNumber;
}

export interface Survey {
  id: string;
  organization_id: string;
  course_run_id: string;
  token: string;
}

export interface Capa {
  id: string;
  organization_id: string;
  title: string;
  status: 'abierta' | 'en_ejecucion' | 'verificada' | 'cerrada';
}

export interface AuditRoomSummary {
  light: TrafficLight;
  clauses: Array<{ clause: ClauseNumber; light: TrafficLight }>;
}

export interface HealthStatus {
  status: string;
}

export interface PresignRequest {
  filename: string;
  content_type: string;
}

export interface PresignResponse {
  url: string;
  key: string;
}
