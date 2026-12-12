import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { CourseRunDetailPage } from '@/features/courses/CourseRunDetailPage';
import { ModoAuditoriaPage } from '@/features/audit-room/ModoAuditoriaPage';
import { ApiError } from '@/api/client';
import { api } from '@/api/endpoints';

vi.mock('@/api/endpoints', () => ({
  api: {
    getCourseRun: vi.fn(),
    listParticipants: vi.fn(),
    issueDiplomas: vi.fn(),
    getReadiness: vi.fn(),
    listAuditRooms: vi.fn(),
    createAuditRoom: vi.fn(),
    getSubscription: vi.fn(),
    createBillingCheckout: vi.fn(),
  },
}));

function renderWithRouter(ui: React.ReactElement, initialEntry: string) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={[initialEntry]}>{ui}</MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('Phase 6 Plan Gating on Diplomas, Audit Room & Annual ZIP Export', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('opens UpgradePlanDialog when diploma issuance returns 402 TRIAL_EXPIRED', async () => {
    vi.mocked(api.getCourseRun).mockResolvedValue({
      course_run: {
        id: 'run-1',
        course_id: 'c-1',
        starts_on: '2026-04-01',
        status: 'in_progress',
        unlock_diploma_on_survey: true,
      },
      course: {
        id: 'c-1',
        name: 'Excel SENCE',
        modality: 'sincronico',
        duration_hours: 16,
        active: true,
      },
      checklist: {
        syllabus_linked: true,
        relator_habilitado: true,
        attendance_attached: true,
        grades_recorded: true,
        surveys_collected: false,
        diplomas_issued: false,
      },
      participant_count: 5,
      passed_count: 5,
      survey_response_count: 0,
    });
    vi.mocked(api.listParticipants).mockResolvedValue({
      data: [],
      meta: { total: 0, limit: 200, offset: 0 },
    });
    vi.mocked(api.issueDiplomas).mockRejectedValue(
      new ApiError(402, 'TRIAL_EXPIRED', 'Tu prueba gratuita de 14 días ha finalizado.'),
    );

    renderWithRouter(
      <Routes>
        <Route path="/cursos/:runId" element={<CourseRunDetailPage />} />
      </Routes>,
      '/cursos/run-1',
    );

    const issueBtn = await screen.findByRole('button', { name: /Emitir Diplomas/i });
    fireEvent.click(issueBtn);

    expect(await screen.findByText(/Activar o Mejorar Plan OTEC Al Día/i)).toBeInTheDocument();
    expect(
      screen.getAllByText(/Tu prueba gratuita de 14 días ha finalizado\./i).length,
    ).toBeGreaterThan(0);
  });

  it('gates annual ZIP export to Plan Pro on Base plan', async () => {
    vi.mocked(api.getReadiness).mockResolvedValue({
      year: 2026,
      score: 90,
      traffic_light: 'verde',
      days_until_audit: 30,
      clauses: [],
      gaps: [],
      computed_at: '2026-04-01T12:00:00Z',
    });
    vi.mocked(api.listAuditRooms).mockResolvedValue({
      data: [],
      meta: { total: 0, limit: 50, offset: 0 },
    });
    vi.mocked(api.getSubscription).mockResolvedValue({
      organization_id: 'org-1',
      plan: 'base',
      plan_name: 'Plan OTEC Base',
      plan_status: 'active',
      price_uf: 1.5,
      uf_clp_rate: 38500,
      estimated_clp: 57750,
      billing_provider: 'flow',
      trial_starts_at: '2026-01-01T00:00:00Z',
      trial_ends_at: '2026-01-15T00:00:00Z',
      trial_days_remaining: 0,
      current_period_start: '2026-04-01T00:00:00Z',
      current_period_end: '2026-05-01T00:00:00Z',
      is_blocked: false,
      usage: { course_runs_used: 10, course_runs_limit: 60, users_used: 2, users_limit: 2 },
      capabilities: { annual_zip_export: false, custom_diploma_template: false },
      available_plans: [],
      recent_events: [],
    });

    renderWithRouter(<ModoAuditoriaPage />, '/auditoria');

    // Wait for subscription to load (Plan Pro badge visible on Base plan)
    expect(await screen.findByText('Plan Pro')).toBeInTheDocument();

    // Clicking annual ZIP export on Base plan opens Pro upgrade modal
    fireEvent.click(screen.getByRole('button', { name: /Exportar ZIP/i }));

    expect(await screen.findByText(/Activar o Mejorar Plan OTEC Al Día/i)).toBeInTheDocument();
    expect(screen.getByText(/disponible en Plan OTEC Pro/i)).toBeInTheDocument();
  });

  it('opens UpgradePlanDialog when audit-room creation returns 402 PLAN_LIMIT_EXCEEDED', async () => {
    vi.mocked(api.getReadiness).mockResolvedValue({
      year: 2026,
      score: 90,
      traffic_light: 'verde',
      days_until_audit: 30,
      clauses: [],
      gaps: [],
      computed_at: '2026-04-01T12:00:00Z',
    });
    vi.mocked(api.listAuditRooms).mockResolvedValue({
      data: [],
      meta: { total: 0, limit: 50, offset: 0 },
    });
    vi.mocked(api.getSubscription).mockResolvedValue({
      organization_id: 'org-1',
      plan: 'trial',
      plan_name: 'Prueba Gratis',
      plan_status: 'expired',
      price_uf: 0,
      uf_clp_rate: 38500,
      estimated_clp: 0,
      billing_provider: null,
      trial_starts_at: '2026-01-01T00:00:00Z',
      trial_ends_at: '2026-01-15T00:00:00Z',
      trial_days_remaining: 0,
      current_period_start: null,
      current_period_end: null,
      is_blocked: true,
      usage: { course_runs_used: 2, course_runs_limit: 2, users_used: 1, users_limit: 2 },
      capabilities: { annual_zip_export: false, custom_diploma_template: false },
      available_plans: [],
      recent_events: [],
    });
    vi.mocked(api.createAuditRoom).mockRejectedValue(
      new ApiError(402, 'PLAN_LIMIT_EXCEEDED', 'Activa un plan vigente para crear Salas de Auditoría.'),
    );

    renderWithRouter(<ModoAuditoriaPage />, '/auditoria');

    fireEvent.click(await screen.findByRole('button', { name: /Crear Sala de Auditoría/i }));
    fireEvent.change(screen.getByLabelText(/Etiqueta del Auditor/i), {
      target: { value: 'SGS 2026' },
    });
    fireEvent.change(screen.getByLabelText(/PIN de acceso/i), {
      target: { value: '654321' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Generar Enlace/i }));

    expect(
      await screen.findByText(/Activa un plan vigente para crear Salas de Auditoría\./i),
    ).toBeInTheDocument();
  });
});
