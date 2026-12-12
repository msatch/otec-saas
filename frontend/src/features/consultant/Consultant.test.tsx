import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ConsultantDashboardPage } from './ConsultantDashboardPage';
import { AppShell } from '@/layouts/AppShell';
import { ApiError, getTenant, setTenant } from '@/api/client';
import { api } from '@/api/endpoints';
import type { ConsultantOtecSummary, OrganizationSummary } from '@/domain/nch2728';

vi.mock('@/api/endpoints', () => ({
  api: {
    organizations: vi.fn(),
    listConsultantOrganizations: vi.fn(),
    getSubscription: vi.fn(),
  },
}));

const LINKED_ORGS: OrganizationSummary[] = [
  {
    id: 'org-norte',
    slug: 'otec-norte',
    legal_name: 'Capacitación Norte SpA',
    brand_name: 'Norte OTEC',
    rut: '76.123.456-0',
    role: 'consultant',
    plan: 'base',
    plan_status: 'active',
  },
  {
    id: 'org-sur',
    slug: 'otec-sur',
    legal_name: 'Capacitación Sur Ltda.',
    brand_name: 'Sur OTEC',
    rut: '77.654.321-3',
    role: 'consultant',
    plan: 'pro',
    plan_status: 'active',
  },
];

const CONSULTANT_SUMMARIES: ConsultantOtecSummary[] = [
  {
    organization_id: 'org-sur',
    slug: 'otec-sur',
    legal_name: 'Capacitación Sur Ltda.',
    brand_name: 'Sur OTEC',
    rut: '77.654.321-3',
    plan: 'pro',
    plan_status: 'active',
    certifying_body: 'Bureau Veritas',
    next_audit_date: '2026-05-01',
    days_until_audit: 18,
    readiness_score: 52,
    traffic_light: 'rojo',
    open_gaps_count: 5,
    overdue_capas_count: 2,
    pending_relators_count: 3,
    incomplete_course_runs_count: 2,
    alerts: [
      {
        clause: 10,
        severity: 'high',
        message: '2 No Conformidad(es) vencida(s) sin cierre.',
      },
    ],
  },
  {
    organization_id: 'org-norte',
    slug: 'otec-norte',
    legal_name: 'Capacitación Norte SpA',
    brand_name: 'Norte OTEC',
    rut: '76.123.456-0',
    plan: 'base',
    plan_status: 'active',
    certifying_body: 'SGS',
    next_audit_date: '2026-10-15',
    days_until_audit: 120,
    readiness_score: 91,
    traffic_light: 'verde',
    open_gaps_count: 0,
    overdue_capas_count: 0,
    pending_relators_count: 0,
    incomplete_course_runs_count: 0,
    alerts: [],
  },
];

function renderAppAt(path: string) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route element={<AppShell />}>
            <Route index element={<div>Inicio OTEC Activa</div>} />
            <Route path="consultor" element={<ConsultantDashboardPage />} />
          </Route>
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('Module 6: Consultant Multi-OTEC Switcher & Dashboard', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    setTenant(null);
    vi.mocked(api.organizations).mockResolvedValue(LINKED_ORGS);
    vi.mocked(api.getSubscription).mockResolvedValue({
      organization_id: 'org-norte',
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
      usage: { course_runs_used: 5, course_runs_limit: 60, users_used: 2, users_limit: 2 },
      capabilities: { annual_zip_export: false, custom_diploma_template: false },
      available_plans: [],
      recent_events: [],
    });
  });

  it('lists linked OTECs with Semáforo NCh 2728, filters by search, and switches X-Organization-Id on "Entrar a OTEC"', async () => {
    vi.mocked(api.listConsultantOrganizations).mockResolvedValue({
      data: CONSULTANT_SUMMARIES,
      meta: { total: 2, limit: 100, offset: 0 },
    });

    renderAppAt('/consultor');

    expect(await screen.findByText('Sur OTEC')).toBeInTheDocument();
    expect(screen.getByText('52%')).toBeInTheDocument();
    expect(screen.getByText('91%')).toBeInTheDocument();
    expect(screen.getByText('2 NC vencidas')).toBeInTheDocument();
    // Consultant link appears in AppShell navigation
    expect(screen.getAllByText('Panel Consultor').length).toBeGreaterThan(0);

    // Filter by search
    const searchInput = screen.getByPlaceholderText(/Buscar por nombre del OTEC o RUT/i);
    fireEvent.change(searchInput, { target: { value: 'Sur' } });
    expect(screen.queryByText('91%')).not.toBeInTheDocument();
    expect(screen.getByText('52%')).toBeInTheDocument();

    // 1-click Entrar a OTEC switches X-Organization-Id and navigates to /
    fireEvent.click(screen.getByRole('button', { name: /Entrar a OTEC/i }));
    expect(getTenant()).toBe('org-sur');
    expect(await screen.findByText('Inicio OTEC Activa')).toBeInTheDocument();
  });

  it('shows clear 403 warning when user has no consultant memberships', async () => {
    vi.mocked(api.listConsultantOrganizations).mockRejectedValue(
      new ApiError(403, 'FORBIDDEN', 'Solo consultores'),
    );

    renderAppAt('/consultor');

    expect(
      await screen.findByText(/No tienes membresías con rol de Consultor NCh 2728 activas/i),
    ).toBeInTheDocument();
  });
});
