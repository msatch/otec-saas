import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { vi } from 'vitest';
import { Providers } from './providers';
import { AppRoutes } from './router';

vi.mock('@/api/endpoints', () => ({
  api: {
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
});
