import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { DashboardPage } from './DashboardPage';
import { api } from '@/api/endpoints';

vi.mock('@/api/endpoints', () => ({
  api: {
    getReadiness: vi.fn(),
    getKpiSummary: vi.fn(),
  },
}));

function renderWithProviders(ui: React.ReactElement) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter>{ui}</MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('DashboardPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('renders Semáforo NCh 2728 score, audit countdown, gaps, and KPIs', async () => {
    vi.mocked(api.getReadiness).mockResolvedValue({
      year: 2026,
      score: 88,
      traffic_light: 'verde',
      days_until_audit: 45,
      clauses: [],
      gaps: [
        {
          clause: 8,
          severity: 'medium',
          message: 'Falta acta de asistencia en Curso Excel',
          action_route: '/app/cursos',
        },
      ],
      computed_at: '2026-04-01T12:00:00Z',
    });

    vi.mocked(api.getKpiSummary).mockResolvedValue({
      year: 2026,
      kpis: [
        {
          metric_key: 'participant_satisfaction',
          name: 'Satisfacción Participantes',
          actual_value: 92.5,
          target_value: 85,
          operator: 'gte',
          status: 'verde',
        },
      ],
      monthly_trend: [],
      by_modality: [],
      low_score_alerts: [],
    });

    renderWithProviders(<DashboardPage />);

    expect(await screen.findByText('88%')).toBeInTheDocument();
    expect(screen.getByText(/Auditoría de Seguimiento en 45 días/i)).toBeInTheDocument();
    expect(screen.getByText('Falta acta de asistencia en Curso Excel')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Revisar brecha/ })).toHaveAttribute(
      'href',
      '/app/cursos',
    );
    expect(screen.getByText('92.5%')).toBeInTheDocument();
  });
});
