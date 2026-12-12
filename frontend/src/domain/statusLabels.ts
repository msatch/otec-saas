import type {
  CapaOrigin,
  CapaStatus,
  CourseRun,
  InternalAuditFindingStatus,
  Modality,
  PlanStatus,
  PlanTier,
  RelatorStatus,
  SgcDocumentStatus,
  SupplierRenewalStatus,
  TrafficLight,
} from './nch2728';

export type SemanticChipColor = 'default' | 'primary' | 'info' | 'success' | 'warning' | 'error';

export const TRAFFIC_LIGHT_DISPLAY: Record<
  TrafficLight,
  { label: string; shortLabel: string; kpiLabel: string; color: 'success' | 'warning' | 'error' }
> = {
  verde: {
    label: 'Listo para auditoría',
    shortLabel: 'Verde',
    kpiLabel: 'En meta',
    color: 'success',
  },
  amarillo: {
    label: 'Atención requerida',
    shortLabel: 'Amarillo',
    kpiLabel: 'En observación',
    color: 'warning',
  },
  rojo: {
    label: 'Riesgo de hallazgos',
    shortLabel: 'Rojo',
    kpiLabel: 'Bajo meta',
    color: 'error',
  },
};

export const MODALITY_DISPLAY: Record<Modality, string> = {
  presencial: 'Presencial',
  sincronico: 'Sincrónico',
  elearning: 'E-Learning',
};

export const COURSE_RUN_STATUS_DISPLAY: Record<
  CourseRun['status'],
  { label: string; color: SemanticChipColor }
> = {
  planned: { label: 'Planificado', color: 'default' },
  in_progress: { label: 'En Ejecución', color: 'info' },
  active: { label: 'En Ejecución', color: 'info' },
  closed: { label: 'Cerrado', color: 'success' },
  cancelled: { label: 'Cancelado', color: 'error' },
};

export const RELATOR_STATUS_DISPLAY: Record<
  RelatorStatus,
  { label: string; color: 'success' | 'warning' | 'error' }
> = {
  habilitado: { label: 'Habilitado', color: 'success' },
  docs_pendientes: { label: 'Docs Pendientes', color: 'error' },
  evaluacion_vencida: { label: 'Evaluación Vencida', color: 'warning' },
};

export const SUPPLIER_RENEWAL_DISPLAY: Record<
  SupplierRenewalStatus,
  { label: string; color: 'success' | 'warning' | 'error' }
> = {
  vigente: { label: 'Vigente', color: 'success' },
  por_vencer: { label: 'Por Vencer', color: 'warning' },
  vencida: { label: 'Vencida', color: 'error' },
};

export const SGC_DOC_STATUS_DISPLAY: Record<
  SgcDocumentStatus,
  { label: string; color: 'default' | 'success' | 'warning' }
> = {
  draft: { label: 'Borrador', color: 'warning' },
  approved: { label: 'Vigente', color: 'success' },
  obsolete: { label: 'Obsoleto', color: 'default' },
};

export const INTERNAL_AUDIT_STATUS_DISPLAY: Record<
  'planned' | 'in_progress' | 'completed',
  { label: string; color: 'default' | 'info' | 'success' }
> = {
  planned: { label: 'Planificada', color: 'default' },
  in_progress: { label: 'En Progreso', color: 'info' },
  completed: { label: 'Completada', color: 'success' },
};

export const FINDING_STATUS_DISPLAY: Record<
  InternalAuditFindingStatus,
  { label: string; color: 'success' | 'warning' | 'error' | 'info' }
> = {
  conforme: { label: 'Conforme', color: 'success' },
  nc_menor: { label: 'NC Menor', color: 'warning' },
  nc_mayor: { label: 'NC Mayor', color: 'error' },
  oportunidad_mejora: { label: 'Oportunidad de Mejora', color: 'info' },
};

export const CAPA_STATUS_DISPLAY: Record<
  CapaStatus,
  { label: string; shortLabel: string; color: 'error' | 'warning' | 'info' | 'success' }
> = {
  open: { label: 'Abierta (Hallazgo)', shortLabel: 'Abierta', color: 'error' },
  in_progress: {
    label: 'En Curso (5 Porqués y Plan)',
    shortLabel: 'En Curso',
    color: 'warning',
  },
  pending_efficacy: {
    label: 'Esperando Eficacia',
    shortLabel: 'Esperando Eficacia',
    color: 'info',
  },
  closed: { label: 'Cerrada (Verificada)', shortLabel: 'Cerrada', color: 'success' },
};

export const CAPA_ORIGIN_DISPLAY: Record<CapaOrigin, string> = {
  complaint: 'Reclamo',
  survey: 'Encuesta (<75%)',
  internal_audit: 'Auditoría Interna',
  external_audit: 'Auditoría Externa',
  other: 'Otro',
};

export const PLAN_TIER_DISPLAY: Record<PlanTier, string> = {
  trial: 'Prueba Gratis',
  base: 'Plan Base',
  pro: 'Plan Pro',
};

export const PLAN_STATUS_DISPLAY: Record<
  PlanStatus,
  { label: string; color: 'info' | 'success' | 'warning' | 'error' | 'default' }
> = {
  trialing: { label: 'En Prueba', color: 'info' },
  active: { label: 'Activo', color: 'success' },
  past_due: { label: 'Pago Pendiente', color: 'warning' },
  pending_payment: { label: 'Activar Plan', color: 'warning' },
  canceled: { label: 'Cancelado', color: 'default' },
  expired: { label: 'Expirado', color: 'error' },
};

export const ROLE_DISPLAY: Record<
  'owner' | 'admin' | 'quality_coordinator' | 'consultant',
  { label: string; color: SemanticChipColor }
> = {
  owner: { label: 'Dueño', color: 'primary' },
  admin: { label: 'Administrador', color: 'default' },
  quality_coordinator: { label: 'Encargado de Calidad', color: 'success' },
  consultant: { label: 'Consultor NCh 2728', color: 'info' },
};

const MANAGEMENT_REVIEW_KEY_MAP: Record<string, string> = {
  year: 'Año del ciclo',
  courses_executed: 'Cursos ejecutados',
  course_runs_total: 'Ejecuciones registradas',
  course_runs_closed: 'Cursos cerrados',
  complete_folders_pct: 'Carpetas completas (%)',
  total_participants: 'Participantes capacitados',
  passed_participants: 'Participantes aprobados',
  diplomas_issued: 'Diplomas emitidos',
  participant_satisfaction_avg: 'Satisfacción participantes (%)',
  client_satisfaction_avg: 'Satisfacción empresas (%)',
  survey_responses: 'Encuestas recolectadas',
  relators_total: 'Relatores registrados',
  relators_habilitados: 'Relatores habilitados',
  relator_evaluation_avg: 'Evaluación promedio relatores',
  suppliers_critical: 'Proveedores críticos',
  complaints_total: 'Reclamos ingresados',
  capas_open: 'Acciones correctivas abiertas',
  capas_closed: 'Acciones correctivas cerradas',
  internal_audits_completed: 'Auditorías internas completadas',
  readiness_score: 'Puntaje Semáforo NCh 2728 (%)',
};

export function formatManagementReviewInputKey(rawKey: string): string {
  const mapped = MANAGEMENT_REVIEW_KEY_MAP[rawKey];
  if (mapped) return mapped;
  const humanized = rawKey.replace(/_/g, ' ').trim();
  if (!humanized) return rawKey;
  return humanized.charAt(0).toUpperCase() + humanized.slice(1);
}
