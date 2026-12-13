import type { Clause8Checklist } from '@/domain/nch2728';

export function missingEvidence(c: Clause8Checklist): string {
  const missing = [
    !c.syllabus_linked && 'diseño instruccional',
    !c.relator_habilitado && 'Relator habilitado',
    !c.attendance_attached && 'asistencia',
    !c.grades_recorded && 'notas',
    !c.surveys_collected && 'encuesta de participante',
    !c.diplomas_issued && 'diploma de participante aprobado',
  ].filter(Boolean);
  return missing.length ? (missing.length === 1 ? 'Falta: ' : 'Faltan: ') + missing.join(', ') : '';
}
