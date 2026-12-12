import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MejoraPage } from './MejoraPage';
import { api } from '@/api/endpoints';

vi.mock('@/api/endpoints', () => ({
  api: {
    listCapa: vi.fn(),
    listInternalAudits: vi.fn(),
    listManagementReviews: vi.fn(),
  },
}));

function renderWithQuery(ui: React.ReactElement) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={qc}>{ui}</QueryClientProvider>);
}

describe('MejoraPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(api.listCapa).mockResolvedValue({
      data: [
        {
          id: 'nc-1',
          origin: 'complaint',
          clause: 10,
          description: 'Reclamo por retraso en envío de diploma',
          status: 'open',
          root_cause_5_whys: [],
          action_plan_json: [],
        },
      ],
      meta: { total: 1, limit: 20, offset: 0 },
    });
    vi.mocked(api.listInternalAudits).mockResolvedValue({
      data: [],
      meta: { total: 0, limit: 20, offset: 0 },
    });
    vi.mocked(api.listManagementReviews).mockResolvedValue({
      data: [],
      meta: { total: 0, limit: 20, offset: 0 },
    });
  });

  it('renders 3 tabs and switches between CAPA, Internal Audit, and Management Review', async () => {
    renderWithQuery(<MejoraPage />);

    expect(await screen.findByText('Reclamo por retraso en envío de diploma')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('tab', { name: /Auditoría Interna/i }));
    expect(
      await screen.findByText(/Aún no hay Auditorías Internas creadas/i),
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole('tab', { name: /Revisión por la Dirección/i }));
    expect(await screen.findByRole('button', { name: /Generar Acta Anual/i })).toBeInTheDocument();
  });
});
