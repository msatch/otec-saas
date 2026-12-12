import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { vi } from 'vitest';
import { Providers } from './providers';
import { AppRoutes } from './router';

vi.mock('@/api/endpoints', () => ({
  api: {
    organizations: vi.fn().mockResolvedValue([
      {
        id: 'org-demo',
        slug: 'otec-demo',
        legal_name: 'OTEC Demo SpA',
        rut: '76.123.456-0',
        role: 'owner',
        plan: 'trial',
        plan_status: 'trialing',
      },
    ]),
    getSubscription: vi.fn().mockResolvedValue({
      organization_id: 'org-demo',
      plan: 'trial',
      plan_name: 'Prueba Gratis',
      plan_status: 'trialing',
      price_uf: 0,
      uf_clp_rate: 38500,
      estimated_clp: 0,
      billing_provider: null,
      trial_starts_at: '2026-04-01T00:00:00Z',
      trial_ends_at: '2026-04-15T00:00:00Z',
      trial_days_remaining: 10,
      current_period_start: null,
      current_period_end: null,
      is_blocked: false,
      usage: { course_runs_used: 0, course_runs_limit: 2, users_used: 1, users_limit: 2 },
      capabilities: { annual_zip_export: false, custom_diploma_template: false },
      available_plans: [],
      recent_events: [],
    }),
    publicGetSelfAssessmentQuestions: vi.fn().mockResolvedValue({
      version: 'nch2728-2015-v1',
      total_weight: 100,
      questions: [],
    }),
    getReadiness: vi.fn().mockResolvedValue({
      year: 2026,
      score: 88,
      traffic_light: 'verde',
      days_until_audit: 45,
      clauses: [],
      gaps: [],
      computed_at: '2026-04-01T12:00:00Z',
    }),
    getKpiSummary: vi.fn().mockResolvedValue({
      year: 2026,
      kpis: [],
      monthly_trend: [],
      by_modality: [],
      low_score_alerts: [],
    }),
    publicGetSurvey: vi.fn().mockResolvedValue({
      otec_legal_name: 'OTEC Ejemplo SpA',
      course_name: 'Excel Avanzado',
      starts_on: '2026-04-01',
      ends_on: '2026-04-05',
      relator_name: 'Juan Pérez',
      respondent_type: 'participant',
      unlock_diploma_on_survey: true,
    }),
  },
}));

describe('app smoke', () => {
  it('renders shell navigation and dashboard', async () => {
    render(
      <Providers router={false}>
        <MemoryRouter initialEntries={['/']}>
          <AppRoutes />
        </MemoryRouter>
      </Providers>,
    );
    expect(screen.getAllByText('Modo Auditoría').length).toBeGreaterThan(0);
    expect(screen.getAllByText('SGC / Lista Maestra').length).toBeGreaterThan(0);
    expect(await screen.findByText(/88/)).toBeInTheDocument();
  });

  it('renders public survey route', async () => {
    render(
      <Providers router={false}>
        <MemoryRouter initialEntries={['/encuesta/abc']}>
          <AppRoutes />
        </MemoryRouter>
      </Providers>,
    );
    expect(await screen.findByText(/Excel Avanzado/)).toBeInTheDocument();
  });

  it('renders public autodiagnostico route', async () => {
    render(
      <Providers router={false}>
        <MemoryRouter initialEntries={['/autodiagnostico']}>
          <AppRoutes />
        </MemoryRouter>
      </Providers>,
    );
    expect(
      await screen.findByText(
        /Autodiagnóstico NCh 2728: ¿Tu OTEC pasa la auditoría de seguimiento hoy\?/i,
      ),
    ).toBeInTheDocument();
  });
});
