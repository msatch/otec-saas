import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { SelfAssessmentPage } from './SelfAssessmentPage';
import { SELF_ASSESSMENT_FALLBACK_QUESTIONS } from '@/domain/selfAssessment';
import { api } from '@/api/endpoints';

vi.mock('@/api/endpoints', () => ({
  api: {
    publicGetSelfAssessmentQuestions: vi.fn(),
    publicSubmitSelfAssessment: vi.fn(),
    getSelfAssessmentReportPdfUrl: vi.fn((url: string) => url),
  },
}));

function renderSelfAssessment() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={['/autodiagnostico']}>
        <Routes>
          <Route path="/autodiagnostico" element={<SelfAssessmentPage />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('Module 6: Public Lead Magnet (/autodiagnostico)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(api.publicGetSelfAssessmentQuestions).mockResolvedValue({
      version: 'nch2728-2015-v1',
      total_weight: 100,
      questions: SELF_ASSESSMENT_FALLBACK_QUESTIONS,
    });
  });

  it('completes 15-question assessment, validates RUT, submits lead, and exposes PDF download link', async () => {
    vi.mocked(api.publicSubmitSelfAssessment).mockResolvedValue({
      lead_id: 'lead-123',
      otec_name: 'Capacitación Pacífico SpA',
      rut: '76.123.456-0',
      total_score: 68,
      traffic_light: 'amarillo',
      risk_label: 'Avance parcial declarado. Prioriza las brechas pendientes.',
      clause_scores: [
        {
          clause: 4,
          title: 'Contexto de la organización',
          score: 10,
          max_score: 10,
          pct: 100,
          status: 'verde',
        },
        {
          clause: 7,
          title: 'Apoyo',
          score: 10,
          max_score: 20,
          pct: 50,
          status: 'rojo',
        },
      ],
      gaps: [
        {
          question_id: 'q07',
          clause: 7,
          severity: 'high',
          answer: 'no',
          recommendation:
            'Completar las carpetas de relatores (CV, títulos, contrato y REUF) antes de asignarlos a cursos.',
        },
      ],
      report_token: 'abcdef123456',
      report_pdf_url: '/api/public/self-assessment/abcdef123456/report.pdf',
      created_at: '2026-04-02T15:00:00Z',
    });

    renderSelfAssessment();

    expect(
      await screen.findByText(
        /Autodiagnóstico NCh 2728: ¿Qué respaldos necesitas revisar\?/i,
      ),
    ).toBeInTheDocument();

    // Wait for questions to load
    const siButtons = await screen.findAllByRole('button', { name: 'Sí, al día' });
    expect(siButtons).toHaveLength(15);

    const continueBtn = screen.getByRole('button', { name: /Continuar a mis datos/i });
    expect(continueBtn).toBeDisabled();

    // Answer all 15 questions
    siButtons.forEach((btn) => fireEvent.click(btn));
    expect(screen.getByText('15/15 respondidas')).toBeInTheDocument();
    expect(continueBtn).toBeEnabled();

    fireEvent.click(continueBtn);

    // Step 2: Lead capture form + invalid RUT check
    fireEvent.change(screen.getByLabelText(/Nombre o Razón Social del OTEC/i), {
      target: { value: 'Capacitación Pacífico SpA' },
    });
    fireEvent.change(screen.getByLabelText(/RUT del OTEC/i), {
      target: { value: '76.123.456-9' },
    });
    fireEvent.change(screen.getByLabelText(/Nombre de contacto/i), {
      target: { value: 'Carolina Muñoz' },
    });
    fireEvent.change(screen.getByLabelText(/Correo electrónico laboral/i), {
      target: { value: 'carolina@pacifico-otec.cl' },
    });

    fireEvent.click(screen.getByRole('button', { name: /Obtener puntaje e informe PDF/i }));
    expect(
      await screen.findByText(/El RUT del OTEC ingresado no es válido/i),
    ).toBeInTheDocument();
    expect(api.publicSubmitSelfAssessment).not.toHaveBeenCalled();

    // Fix RUT to valid modulo-11 RUT and submit
    fireEvent.change(screen.getByLabelText(/RUT del OTEC/i), {
      target: { value: '761234560' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Obtener puntaje e informe PDF/i }));

    // Step 3: Score, breakdown, gaps, and PDF button
    expect(screen.getByText(/se basa en tus respuestas/i)).toBeVisible();
    expect(await screen.findByText(/Semáforo NCh 2728: 68%/i)).toBeInTheDocument();
    expect(
      screen.getByText(/Avance parcial declarado. Prioriza las brechas pendientes./i),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/Completar las carpetas de relatores/i),
    ).toBeInTheDocument();

    const pdfLink = screen.getByRole('link', { name: /Descargar Informe de Brechas \(PDF\)/i });
    expect(pdfLink).toHaveAttribute('href', '/api/public/self-assessment/abcdef123456/report.pdf');
    expect(api.publicSubmitSelfAssessment).toHaveBeenCalledWith(
      expect.objectContaining({
        otec_name: 'Capacitación Pacífico SpA',
        rut: '76.123.456-0',
        contact_name: 'Carolina Muñoz',
        email: 'carolina@pacifico-otec.cl',
      }),
    );
  });
});
