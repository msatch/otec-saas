import { useParams } from 'react-router-dom';
import { PlaceholderPage } from '@/components/PlaceholderPage';

// TODO: split each into its own feature folder file as modules grow.
export const DashboardPage = () => (
  <PlaceholderPage title="Inicio" subtitle="Resumen / Semáforo NCh 2728" clause="Cláusulas 4–10" />
);
export const CoursesPage = () => (
  <PlaceholderPage title="Cursos" subtitle="Catálogo y Carpetas de Curso" clause="Cláusula 8" />
);
export const RelatorsPage = () => (
  <PlaceholderPage
    title="Relatores"
    subtitle="Relatores y Proveedores Críticos"
    clause="Cláusula 7"
  />
);
export const SurveysPage = () => (
  <PlaceholderPage
    title="Encuestas"
    subtitle="Encuestas QR e Indicadores de Calidad"
    clause="Cláusula 9"
  />
);
export const CapaSgcPage = () => (
  <PlaceholderPage
    title="Mejora"
    subtitle="SGC, Lista Maestra y Acciones Correctivas"
    clause="Cláusulas 5, 6, 10"
  />
);
export const AuditRoomPage = () => (
  <PlaceholderPage
    title="Modo Auditoría"
    subtitle="Semáforo y Sala de Auditoría"
    clause="Cláusulas 4–10"
  />
);

export const RelatorUploadPage = () => {
  const { uploadToken } = useParams();
  return <PlaceholderPage title="Carga de documentos del Relator" subtitle={`Token: ${uploadToken}`} clause="Cláusula 7" />;
};
export const PublicSurveyPage = () => {
  const { surveyToken } = useParams();
  return <PlaceholderPage title="Encuesta de satisfacción" subtitle={`Token: ${surveyToken}`} clause="Cláusula 9" />;
};
export const ComplaintsPage = () => {
  const { orgSlug } = useParams();
  return <PlaceholderPage title="Reclamos y sugerencias" subtitle={`OTEC: ${orgSlug}`} clause="Cláusula 9" />;
};
export const PublicAuditRoomPage = () => {
  const { shareToken } = useParams();
  return <PlaceholderPage title="Sala de Auditoría" subtitle={`Token: ${shareToken}`} clause="Cláusulas 4–10" />;
};
export const VerifyDiplomaPage = () => {
  const { diplomaCode } = useParams();
  return <PlaceholderPage title="Verificación de diploma" subtitle={`Código: ${diplomaCode}`} clause="Cláusula 8" />;
};
