import { Platform } from './Platform';
import { Box, CircularProgress, Stack, Typography } from '@mui/material';
import { Navigate, Route, Routes, useLocation, useParams } from 'react-router-dom';
import { AuthProvider, useAuth } from '@/app/AuthContext';
import { AppShell } from '@/layouts/AppShell';
import { PublicShell } from '@/layouts/PublicShell';
import { LoginPage } from '@/features/auth/LoginPage';
import { BootstrapOrganizationPage } from '@/features/auth/BootstrapOrganizationPage';
import { DashboardPage } from '@/features/dashboard/DashboardPage';
import { OnboardingPage } from '@/features/onboarding-sgc/OnboardingPage';
import { SgcListPage } from '@/features/onboarding-sgc/SgcListPage';
import { CoursesPage } from '@/features/courses/CoursesPage';
import { CourseRunDetailPage } from '@/features/courses/CourseRunDetailPage';
import { RelatorsPage } from '@/features/relators/RelatorsPage';
import { SuppliersPage } from '@/features/relators/SuppliersPage';
import { SurveysPage } from '@/features/surveys/SurveysPage';
import { KpisPage } from '@/features/surveys/KpisPage';
import { MejoraPage } from '@/features/capa/MejoraPage';
import { ModoAuditoriaPage } from '@/features/audit-room/ModoAuditoriaPage';
import { SubscriptionPage } from '@/features/billing/SubscriptionPage';
import { ConsultantDashboardPage } from '@/features/consultant/ConsultantDashboardPage';
import { MyOtecsHubPage } from '@/features/profile/MyOtecsHubPage';
import { ProfilePage } from '@/features/profile/ProfilePage';
import { TeamPage } from '@/features/team/TeamPage';
import { RelatorUploadPage } from '@/pages/public/RelatorUploadPage';
import { SurveyPage } from '@/pages/public/SurveyPage';
import { ComplaintsPage } from '@/pages/public/ComplaintsPage';
import { AuditRoomPage } from '@/pages/public/AuditRoomPage';
import { VerifyDiplomaPage } from '@/pages/public/VerifyDiplomaPage';
import { SelfAssessmentPage } from '@/pages/public/SelfAssessmentPage';

function LegacyCourseRunRedirect() {
  const { runId } = useParams();
  return <Navigate to={runId ? `/cursos/${runId}` : '/cursos'} replace />;
}

function ProtectedAppShell() {
  const location = useLocation();
  const { isLoading, isAuthenticated, needsOrganizationSetup } = useAuth();

  if (isLoading) {
    return (
      <Box
        sx={{
          minHeight: '70vh',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        <Stack spacing={2} alignItems="center">
          <CircularProgress size={32} />
          <Typography variant="body2" color="text.secondary">
            Verificando sesión…
          </Typography>
        </Stack>
      </Box>
    );
  }

  if (!isAuthenticated) {
    const next = encodeURIComponent(`${location.pathname}${location.search}`);
    return <Navigate to={`/ingresar?next=${next}`} replace />;
  }

  if (needsOrganizationSetup && location.pathname === '/mis-otecs') {
    return (
      <Box maxWidth={900} mx="auto" p={3}>
        <MyOtecsHubPage />
      </Box>
    );
  }
  if (needsOrganizationSetup) {
    return <Navigate to="/crear-otec" replace />;
  }

  return <AppShell />;
}

export function AppRoutes() {
  return (
    <AuthProvider>
      <Routes>
        <Route path="/admin" element={<Platform />} />
        <Route element={<ProtectedAppShell />}>
          <Route index element={<DashboardPage />} />
          <Route path="onboarding" element={<OnboardingPage />} />
          <Route path="sgc" element={<SgcListPage />} />
          <Route path="cursos" element={<CoursesPage />} />
          <Route path="cursos/:runId" element={<CourseRunDetailPage />} />
          <Route path="relatores" element={<RelatorsPage />} />
          <Route path="proveedores" element={<SuppliersPage />} />
          <Route path="encuestas" element={<SurveysPage />} />
          <Route path="indicadores" element={<KpisPage />} />
          <Route path="mejora" element={<MejoraPage />} />
          <Route path="auditoria" element={<ModoAuditoriaPage />} />
          <Route path="suscripcion" element={<SubscriptionPage />} />
          <Route path="consultor" element={<ConsultantDashboardPage />} />
          <Route path="mis-otecs" element={<MyOtecsHubPage />} />
          <Route path="perfil" element={<ProfilePage />} />
          <Route path="equipo" element={<TeamPage />} />
          {/* Legacy / spec /app/* aliases */}
          <Route path="app/onboarding" element={<Navigate to="/onboarding" replace />} />
          <Route path="app/sgc" element={<Navigate to="/sgc" replace />} />
          <Route path="app/cursos" element={<Navigate to="/cursos" replace />} />
          <Route path="app/cursos/:runId" element={<LegacyCourseRunRedirect />} />
          <Route path="app/relatores" element={<Navigate to="/relatores" replace />} />
          <Route path="app/proveedores" element={<Navigate to="/proveedores" replace />} />
          <Route path="app/encuestas" element={<Navigate to="/encuestas" replace />} />
          <Route path="app/indicadores" element={<Navigate to="/indicadores" replace />} />
          <Route path="app/mejora" element={<Navigate to="/mejora" replace />} />
          <Route path="app/auditoria" element={<Navigate to="/auditoria" replace />} />
          <Route path="app/suscripcion" element={<Navigate to="/suscripcion" replace />} />
          <Route path="app/consultor" element={<Navigate to="/consultor" replace />} />
          <Route path="modo-auditoria" element={<Navigate to="/auditoria" replace />} />
        </Route>
        <Route element={<PublicShell />}>
          <Route path="ingresar" element={<LoginPage />} />
          <Route path="login" element={<Navigate to="/ingresar" replace />} />
          <Route path="crear-otec" element={<BootstrapOrganizationPage />} />
          <Route path="relator-upload/:uploadToken" element={<RelatorUploadPage />} />
          <Route path="encuesta/:surveyToken" element={<SurveyPage />} />
          <Route path="reclamos/:orgSlug" element={<ComplaintsPage />} />
          <Route path="sala-auditoria/:shareToken" element={<AuditRoomPage />} />
          <Route path="verificar/:diplomaCode" element={<VerifyDiplomaPage />} />
          <Route path="autodiagnostico" element={<SelfAssessmentPage />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Route>
      </Routes>
    </AuthProvider>
  );
}
