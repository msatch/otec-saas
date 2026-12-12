import type { SelfAssessmentAnswer, SelfAssessmentQuestion } from '@/domain/nch2728';

export const SELF_ASSESSMENT_ANSWER_OPTIONS: Array<{
  value: SelfAssessmentAnswer;
  label: string;
  description: string;
  color: 'success' | 'warning' | 'error';
}> = [
  {
    value: 'si',
    label: 'Sí, al día',
    description: 'Implementado y con respaldo vigente',
    color: 'success',
  },
  {
    value: 'parcial',
    label: 'Parcial / Desactualizado',
    description: 'Existe pero incompleto o atrasado',
    color: 'warning',
  },
  {
    value: 'no',
    label: 'No tenemos',
    description: 'Sin respaldo o no implementado',
    color: 'error',
  },
];

export const SELF_ASSESSMENT_FALLBACK_QUESTIONS: SelfAssessmentQuestion[] = [
  {
    id: 'q01',
    clause: 4,
    weight: 5,
    prompt:
      '¿Tu OTEC tiene definido y documentado el alcance del SGC acorde a las modalidades que realmente dicta (Presencial, Sincrónico/Zoom, E-learning)?',
  },
  {
    id: 'q02',
    clause: 4,
    weight: 5,
    prompt:
      '¿Tienes identificadas las partes interesadas relevantes (SENCE, OTICs, empresas mandantes, participantes) y sus requisitos vigentes?',
  },
  {
    id: 'q03',
    clause: 5,
    weight: 5,
    prompt:
      '¿La Política de Calidad (POL-01) está aprobada por la Dirección, fechada y comunicada al equipo y relatores?',
  },
  {
    id: 'q04',
    clause: 5,
    weight: 5,
    prompt:
      '¿Están formalmente asignados los roles y responsabilidades del SGC (Dirección y Encargado de Calidad)?',
  },
  {
    id: 'q05',
    clause: 6,
    weight: 5,
    prompt:
      '¿Cuentas con una Matriz de Riesgos y Oportunidades (MTZ-01) actualizada al último año con acciones preventivas?',
  },
  {
    id: 'q06',
    clause: 6,
    weight: 5,
    prompt:
      '¿Tienes Objetivos e Indicadores de Calidad medibles para el ciclo actual (ej. satisfacción ≥ 85%, cumplimiento de carpetas 100%)?',
  },
  {
    id: 'q07',
    clause: 7,
    weight: 8,
    prompt:
      '¿Todos tus relatores activos tienen carpeta completa y vigente (CV actualizado, títulos/certificaciones y contrato firmado)?',
  },
  {
    id: 'q08',
    clause: 7,
    weight: 6,
    prompt:
      '¿Realizas y documentas anualmente la Evaluación de Desempeño de Relatores y Proveedores Críticos?',
  },
  {
    id: 'q09',
    clause: 7,
    weight: 6,
    prompt:
      '¿Tu Lista Maestra de Documentos y Registros controla versiones vigentes y obsoletas sin copias desactualizadas?',
  },
  {
    id: 'q10',
    clause: 8,
    weight: 10,
    prompt:
      '¿Cada curso ejecutado cuenta con su Carpeta del Curso completa (diseño instruccional/Código SENCE, nómina, respaldo LCE/SIRA y notas)?',
  },
  {
    id: 'q11',
    clause: 8,
    weight: 10,
    prompt:
      '¿Emites diplomas o certificados con trazabilidad y registro de entrega vinculado a los participantes aprobados?',
  },
  {
    id: 'q12',
    clause: 9,
    weight: 7,
    prompt:
      '¿Recolectas y tabulas encuestas de satisfacción de participantes y empresas mandantes con fechas auténticas post-curso?',
  },
  {
    id: 'q13',
    clause: 9,
    weight: 8,
    prompt:
      '¿Ejecutaste tu Auditoría Interna anual (Cl. 9.2) y el Acta de Revisión por la Dirección (Cl. 9.3) en los últimos 12 meses?',
  },
  {
    id: 'q14',
    clause: 10,
    weight: 7,
    prompt:
      '¿Dispones de un Buzón de Reclamos y Sugerencias activo con registro de plazos de respuesta (SLA)?',
  },
  {
    id: 'q15',
    clause: 10,
    weight: 8,
    prompt:
      '¿Tus No Conformidades incluyen análisis de causa raíz (ej. 5 Porqués), plan de acción y Verificación de Eficacia a 30–60 días?',
  },
];
