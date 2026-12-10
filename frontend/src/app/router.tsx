import { Route, Routes } from 'react-router-dom';
import { AppShell } from '@/layouts/AppShell';
import { PublicShell } from '@/layouts/PublicShell';
import {
  AuditRoomPage,
  CapaSgcPage,
  ComplaintsPage,
  CoursesPage,
  DashboardPage,
  PublicAuditRoomPage,
  PublicSurveyPage,
  RelatorUploadPage,
  RelatorsPage,
  SurveysPage,
  VerifyDiplomaPage,
} from '@/features/modules';

export function AppRoutes() {
  return (
    <Routes>
      <Route element={<AppShell />}>
        <Route index element={<DashboardPage />} />
        <Route path="cursos" element={<CoursesPage />} />
        <Route path="relatores" element={<RelatorsPage />} />
        <Route path="encuestas" element={<SurveysPage />} />
        <Route path="mejora" element={<CapaSgcPage />} />
        <Route path="modo-auditoria" element={<AuditRoomPage />} />
      </Route>
      <Route element={<PublicShell />}>
        <Route path="relator-upload/:uploadToken" element={<RelatorUploadPage />} />
        <Route path="encuesta/:surveyToken" element={<PublicSurveyPage />} />
        <Route path="reclamos/:orgSlug" element={<ComplaintsPage />} />
        <Route path="sala-auditoria/:shareToken" element={<PublicAuditRoomPage />} />
        <Route path="verificar/:diplomaCode" element={<VerifyDiplomaPage />} />
        <Route path="*" element={<DashboardPage />} />
      </Route>
    </Routes>
  );
}
