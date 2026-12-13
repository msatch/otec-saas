import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { api } from '@/api/endpoints';
import { ApiError } from '@/api/client';
import { ModoAuditoriaPage } from '../audit-room/ModoAuditoriaPage';
import { CoursesPage } from './CoursesPage';
import { CourseRunDetailPage } from './CourseRunDetailPage';
import { AuditRoomPage } from '@/pages/public/AuditRoomPage';

vi.mock('@/api/endpoints', () => ({
  api: {
    listCourseRuns: vi.fn(),
    listCourses: vi.fn(),
    listRelators: vi.fn(),
    getCourseRun: vi.fn(),
    listParticipants: vi.fn(),
    closeCourseRun: vi.fn(),
    getReadiness: vi.fn(),
    listAuditRooms: vi.fn(),

    publicGetAuditRoom: vi.fn(),
    publicUnlockAuditRoom: vi.fn(),
    presignEvidence: vi.fn(),
    updateCourseRun: vi.fn(),
  },
}));
const tenant = vi.hoisted(() => ({
  activeOrganizationId: 'org',
  activeOrganization: { role: 'owner' },
}));
vi.mock('@/app/TenantContext', () => ({ useTenant: () => tenant }));
const detail = {
  course_run: {
    id: 'one',
    course_id: 'c',
    course_name: 'Excel',
    status: 'closed' as const,
    starts_on: '2026-01-01',
    unlock_diploma_on_survey: true,
  },
  course: {
    id: 'c',
    name: 'Excel',
    duration_hours: 8,
    modality: 'presencial' as const,
    active: true,
  },
  checklist: {
    syllabus_linked: true,
    relator_habilitado: true,
    attendance_attached: true,
    grades_recorded: true,
    surveys_collected: false,
    diplomas_issued: true,
    completed_count: 5,
    total_count: 6,
  },
  participant_count: 1,
  passed_count: 1,
  survey_response_count: 0,
  diploma_count: 1,
};
const open = { ...detail, course_run: { ...detail.course_run, status: 'in_progress' as const } };
const empty = { data: [], meta: { total: 0, offset: 0, limit: 100 } };
function show(path = '/cursos/one') {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path="/cursos/:runId" element={<CourseRunDetailPage />} />
          <Route path="/cursos" element={<CoursesPage />} />
          <Route path="/auditoria" element={<ModoAuditoriaPage />} />
          <Route path="/sala-auditoria/:shareToken" element={<AuditRoomPage />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}
describe('Carpeta del Curso', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    tenant.activeOrganizationId = 'org';
    tenant.activeOrganization.role = 'owner';
    vi.mocked(api.getCourseRun).mockResolvedValue(open);
    vi.mocked(api.listParticipants).mockResolvedValue(empty);
    vi.mocked(api.listAuditRooms).mockResolvedValue(empty);
    vi.mocked(api.listCourses).mockResolvedValue(empty);
    vi.mocked(api.listRelators).mockResolvedValue(empty);
  });
  it('refreshes participant feedback without counting a company response', async () => {
    show();
    expect(await screen.findByText('Falta una respuesta de participante')).toBeVisible();
    expect(screen.getByText('Mostrar QR')).toBeEnabled();
    fireEvent.click(screen.getByText('Actualizar respuestas'));
    await waitFor(() => expect(api.getCourseRun).toHaveBeenCalledTimes(2));
    expect(screen.getByText('Falta una respuesta de participante')).toBeVisible();
    vi.mocked(api.getCourseRun).mockResolvedValue({
      ...open,
      survey_response_count: 1,
      checklist: { ...open.checklist, surveys_collected: true, completed_count: 6 },
    });
    await waitFor(() => expect(screen.getByText('Actualizar respuestas')).toBeEnabled());
    fireEvent.click(screen.getByText('Actualizar respuestas'));
    expect(await screen.findByText('6/6 completadas')).toBeVisible();
    expect(screen.getByText('Respuestas de participantes: 1')).toBeVisible();
    fireEvent.click(screen.getByText('Cerrar Curso'));
    await waitFor(() => expect(api.closeCourseRun).toHaveBeenCalledTimes(1));
    expect(screen.queryByRole('dialog')).toBeNull();
  });
  it('allows review before closing and keeps the outstanding check visible', async () => {
    show();
    fireEvent.click(await screen.findByText('Cerrar Curso'));
    fireEvent.click(await screen.findByText('Revisar carpeta'));
    expect(api.closeCourseRun).not.toHaveBeenCalled();
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    vi.mocked(api.getCourseRun).mockResolvedValue(detail);
    fireEvent.click(screen.getByText('Cerrar Curso'));
    fireEvent.click(await screen.findByText('Cerrar ejecución'));
    await waitFor(() => expect(screen.queryByText('Cerrar Curso')).toBeNull());
    expect(api.closeCourseRun).toHaveBeenCalledTimes(1);
    expect(screen.getByText('Falta una respuesta de participante')).toBeInTheDocument();
  });
  it('does not reuse evidence from another tenant during a late response', async () => {
    let finish!: (value: typeof open) => void;
    vi.mocked(api.getCourseRun)
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            finish = resolve;
          }),
      )
      .mockResolvedValue({ ...open, course: { ...open.course, name: 'Otro curso' } });
    const qc = new QueryClient();
    const view = () => (
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={['/cursos/one']}>
          <Routes>
            <Route path="/cursos/:runId" element={<CourseRunDetailPage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>
    );
    const { rerender } = render(view());
    tenant.activeOrganizationId = 'other';
    rerender(view());
    finish(open);
    expect(await screen.findByText(/Carpeta del Curso: Otro curso/)).toBeVisible();
    expect(screen.queryByText(/Carpeta del Curso: Excel/)).toBeNull();
  });
  it('distinguishes a diploma code from evidence of approval', async () => {
    vi.mocked(api.getCourseRun).mockResolvedValue({
      ...open,
      checklist: { ...open.checklist, diplomas_issued: false },
    });
    show();
    expect(
      await screen.findByText(/Ningún diploma corresponde a una aprobación registrada/),
    ).toBeVisible();
  });
  it('assigns a habilitado from this OTEC and waits for the updated folder', async () => {
    vi.mocked(api.getCourseRun).mockResolvedValue({
      ...open,
      checklist: { ...open.checklist, relator_habilitado: false },
    });
    const relator = {
      id: 'r1',
      full_name: 'Paz Soto',
      rut: '11.111.111-1',
      specialties: [],
      status: 'habilitado' as const,
    };
    vi.mocked(api.listRelators).mockResolvedValue({
      ...empty,
      data: [
        relator,
        { ...relator, id: 'r2', full_name: 'Otra persona', status: 'docs_pendientes' },
      ],
    });
    show();
    fireEvent.click(await screen.findByText('Revisar Relator'));
    const select = await screen.findByRole('combobox', { name: /Relator habilitado/ });
    await screen.findByRole('option', { name: /Paz Soto/ });
    expect(screen.queryByRole('option', { name: /Otra persona/ })).toBeNull();
    fireEvent.change(select, { target: { value: 'r1' } });
    vi.mocked(api.getCourseRun).mockResolvedValue({ ...open, relator });
    fireEvent.click(screen.getByText('Asignar Relator'));
    await waitFor(() =>
      expect(api.updateCourseRun).toHaveBeenCalledWith('one', { relator_id: 'r1' }),
    );
    await waitFor(() => expect(screen.queryByText('Revisar Relator')).toBeNull());
    expect(screen.getByText('Relator: Paz Soto')).toBeVisible();
  });
  it('keeps consultant access read-only', async () => {
    tenant.activeOrganization.role = 'consultant';
    show();
    await screen.findByText('5/6 completadas');
    expect(screen.queryByText('Cerrar Curso')).toBeNull();
    expect(screen.queryByText('Emitir Diplomas')).toBeNull();
  });
  it('opens the exact year and pending set from readiness', async () => {
    vi.mocked(api.getReadiness).mockResolvedValue({
      year: 2026,
      score: 75,
      traffic_light: 'amarillo',
      clauses: [],
      computed_at: '2026-02-01',
      gaps: [
        {
          clause: 8,
          severity: 'high',
          message: 'Ver 2 carpetas pendientes',
          action_route: '/cursos?year=2026&incomplete=true',
        },
      ],
    });
    vi.mocked(api.listCourseRuns).mockResolvedValue({
      data: ['Excel', 'Word'].map((name) => ({
        ...detail.course_run,
        id: name,
        course_name: name,
        checklist: detail.checklist,
      })),
      meta: { limit: 100, offset: 0, total: 2, cycle_total: 3, complete: 1 },
    });
    show('/auditoria');
    fireEvent.click(await screen.findByText('Ver 2 carpetas pendientes'));
    await screen.findByText('Excel');
    expect(api.listCourseRuns).toHaveBeenCalledWith(
      expect.objectContaining({ year: 2026, incomplete: true }),
    );
    expect(screen.getAllByText(/Falta: encuesta/)).toHaveLength(2);
    expect(screen.getByText(/1 de 3 carpetas completas/)).toBeVisible();
    fireEvent.click(screen.getByText('Word'));
    vi.mocked(api.listCourseRuns).mockResolvedValue({
      ...empty,
      meta: { ...empty.meta, cycle_total: 3, complete: 3 },
    });
    fireEvent.click(await screen.findByText('Volver a Cursos'));
    expect(await screen.findByText('Sin carpetas pendientes')).toBeVisible();
    expect(api.listCourseRuns).toHaveBeenLastCalledWith(
      expect.objectContaining({ year: 2026, incomplete: true }),
    );
  });
  it('keeps failed evidence pending and permits retry after a failed metadata save', async () => {
    const pending = { ...open, checklist: { ...open.checklist, attendance_attached: false } };
    vi.mocked(api.getCourseRun).mockResolvedValue(pending);
    vi.mocked(api.presignEvidence).mockResolvedValue({
      key: 'key',
      url: 'https://example.invalid',
      expires_in_seconds: 300,
    });
    vi.mocked(api.updateCourseRun).mockRejectedValueOnce(new Error('No se pudo guardar'));
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true }));
    try {
      const { container } = show();
      await screen.findByText('4/6 completadas');
      const input = container.querySelector('input[accept*=".pdf"]')!;
      const upload = () =>
        fireEvent.change(input, {
          target: { files: [new File(['test'], 'lista.pdf', { type: 'application/pdf' })] },
        });
      upload();
      expect(await screen.findByText('No se pudo guardar')).toBeVisible();
      expect(screen.getByText('4/6 completadas')).toBeVisible();
      vi.mocked(api.getCourseRun).mockResolvedValue(open);
      upload();
      expect(await screen.findByText('5/6 completadas')).toBeVisible();
      expect(api.updateCourseRun).toHaveBeenLastCalledWith('one', { attendance_key: 'key' });
    } finally {
      vi.unstubAllGlobals();
    }
  });
  it('distinguishes no runs from a denied request', async () => {
    vi.mocked(api.listCourseRuns)
      .mockResolvedValueOnce({ ...empty, meta: { ...empty.meta, cycle_total: 0, complete: 0 } })
      .mockRejectedValueOnce(new Error('Acceso denegado'));
    show('/cursos?year=2026&incomplete=true');
    expect(await screen.findByText('Sin ejecuciones en este período')).toBeVisible();
    fireEvent.click(screen.getByText('Actualizar'));
    expect(await screen.findByText(/Acceso denegado/)).toBeVisible();
    expect(screen.queryByText('Sin ejecuciones en este período')).toBeNull();
  });
  it('rejects malformed filters before loading the list', async () => {
    show('/cursos?year=bad&incomplete=true');
    expect(await screen.findByText(/Filtro de cursos inválido/)).toBeVisible();
    expect(api.listCourseRuns).not.toHaveBeenCalled();
  });
  it('reads nested course evidence without internal action links', async () => {
    vi.mocked(api.publicGetAuditRoom).mockResolvedValue({
      otec_legal_name: 'OTEC',
      cycle_year: 2026,
      auditor_label: 'Test',
      expires_at: new Date(Date.now() + 60000).toISOString(),
      pin_required: true,
    });
    vi.mocked(api.publicUnlockAuditRoom).mockResolvedValue({
      organization: { legal_name: 'OTEC' },
      course_runs: [detail],
      sgc_documents: [],
      suppliers: [],
      relators: [],
      audit_events: [],
      kpi_summary: { year: 2026, kpis: [] },
      internal_audits: [],
      management_reviews: [],
      non_conformities: [],
    } as unknown as Awaited<ReturnType<typeof api.publicUnlockAuditRoom>>);
    show('/sala-auditoria/token');
    fireEvent.change(await screen.findByLabelText(/PIN de acceso/i), {
      target: { value: '123456' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Ingresar a Sala/ }));
    fireEvent.click(await screen.findByRole('tab', { name: /Carpetas de Cursos/ }));
    expect(await screen.findByText('Excel')).toBeVisible();
    expect(screen.getByText('5/6')).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: /Revisar respaldos de Excel/ }));
    expect(await screen.findByText('Respuestas de participantes: 0')).toBeVisible();
    expect(screen.getByText('Diplomas emitidos: 1')).toBeVisible();
    expect(screen.getByText('Notas registradas en la nómina')).toBeVisible();
    expect(screen.queryByText('Emitir Diplomas')).toBeNull();
    expect(screen.queryByRole('link', { name: /Excel/ })).toBeNull();
    vi.mocked(api.publicGetAuditRoom).mockRejectedValueOnce(
      new ApiError(410, 'TOKEN_EXPIRED', 'Revocada'),
    );
    fireEvent(window, new Event('visibilitychange'));
    expect(await screen.findByText(/ha expirado/)).toBeVisible();
    expect(screen.queryByText('Diplomas emitidos: 1')).toBeNull();
  });
});
