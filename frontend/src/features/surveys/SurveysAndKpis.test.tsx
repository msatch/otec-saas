import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { KpisPage } from './KpisPage';
import { SurveyPage } from '@/pages/public/SurveyPage';
import { ComplaintsPage } from '@/pages/public/ComplaintsPage';
import { api } from '@/api/endpoints';

vi.mock('@/api/endpoints', () => ({
  api: {
    getKpiSummary: vi.fn(),
    listQualityObjectives: vi.fn(),
    updateQualityObjective: vi.fn(),
    createCapa: vi.fn(),
    publicGetSurvey: vi.fn(),
    publicSubmitSurvey: vi.fn(),
    publicGetComplaintOrg: vi.fn(),
    publicSubmitComplaint: vi.fn(),
  },
}));

function renderWithQuery(ui: React.ReactElement, initialEntries = ['/']) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={initialEntries}>{ui}</MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('Module 4 — KPIs, Public Survey & Complaints', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('renders KPI cards and low-score alert with Abrir No Conformidad button', async () => {
    vi.mocked(api.getKpiSummary).mockResolvedValue({
      year: 2026,
      kpis: [
        {
          metric_key: 'participant_satisfaction',
          name: 'Satisfacción Participantes',
          actual_value: 72.0,
          target_value: 85,
          operator: 'gte',
          status: 'rojo',
        },
      ],
      monthly_trend: [{ month: '2026-03', participant_pct: 72, response_count: 10 }],
      by_modality: [{ modality: 'presencial', participant_pct: 72, run_count: 1 }],
      low_score_alerts: [
        {
          course_run_id: 'run-1',
          course_name: 'Excel Avanzado',
          starts_on: '2026-03-01',
          participant_pct: 72.0,
          response_count: 10,
        },
      ],
    });
    vi.mocked(api.listQualityObjectives).mockResolvedValue({
      data: [
        {
          id: 'obj-1',
          year: 2026,
          metric_key: 'participant_satisfaction',
          name: 'Satisfacción Participantes',
          target_value: 85,
          operator: 'gte',
        },
      ],
      meta: { total: 1, limit: 20, offset: 0 },
    });

    renderWithQuery(<KpisPage />);

    expect((await screen.findAllByText('72.0%')).length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText(/Excel Avanzado/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Abrir No Conformidad/i })).toBeInTheDocument();
  });

  it('submits public participant survey and displays unlocked diploma link', async () => {
    vi.mocked(api.publicGetSurvey).mockResolvedValue({
      otec_legal_name: 'Capacitaciones Andes SpA',
      course_name: 'Liderazgo Efectivo',
      starts_on: '2026-03-10',
      respondent_type: 'participant',
      unlock_diploma_on_survey: true,
    });
    vi.mocked(api.publicSubmitSurvey).mockResolvedValue({
      submitted: true,
      overall_score: 5,
      unlocked_diploma_code: 'OTEC-2026-ABC123',
      verify_url: '/verificar/OTEC-2026-ABC123',
    });

    renderWithQuery(
      <Routes>
        <Route path="/encuesta/:surveyToken" element={<SurveyPage />} />
      </Routes>,
      ['/encuesta/tok-123'],
    );

    expect(await screen.findByText(/Liderazgo Efectivo/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/Tu RUT .*opcional/i)).toBeVisible();
    expect(screen.getByText(/si tienes un diploma disponible/i)).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: /Enviar Encuesta/i }));

    expect(await screen.findByText(/OTEC-2026-ABC123/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Descargar \/ Verificar Diploma/i })).toHaveAttribute(
      'href',
      '/verificar/OTEC-2026-ABC123',
    );
  });

  it('renders public Buzón de Reclamos and displays ticket confirmation', async () => {
    vi.mocked(api.publicGetComplaintOrg).mockResolvedValue({
      slug: 'andes-otec',
      legal_name: 'Capacitaciones Andes SpA',
      brand_name: 'Andes OTEC',
    });
    vi.mocked(api.publicSubmitComplaint).mockResolvedValue({
      ticket_id: 'TKT-999',
      received_at: '2026-04-01T10:00:00Z',
      sla_due_on: '2026-04-16',
    });

    renderWithQuery(
      <Routes>
        <Route path="/reclamos/:orgSlug" element={<ComplaintsPage />} />
      </Routes>,
      ['/reclamos/andes-otec'],
    );

    const descInput = await screen.findByLabelText(/Descripción detallada/i);
    fireEvent.change(descInput, {
      target: { value: 'Demora en entrega de diploma' },
    });
    fireEvent.change(screen.getByLabelText(/Correo electrónico o teléfono/i), {
      target: { value: 'alumno@correo.cl' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Enviar al Buzón/i }));

    expect(await screen.findByText(/TKT-999/)).toBeInTheDocument();
    expect(screen.getByText(/2026-04-16/)).toBeInTheDocument();
  });
});
