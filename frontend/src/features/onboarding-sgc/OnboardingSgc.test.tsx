import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { OnboardingPage } from './OnboardingPage';
import { SgcListPage } from './SgcListPage';

vi.mock('@/api/endpoints', () => ({
  api: {
    getCurrentOrganization: vi.fn().mockResolvedValue({
      id: 'org-1',
      slug: 'otec-demo',
      legal_name: 'Capacitación Demo SpA',
      rut: '76.123.456-K',
      modalities: ['presencial'],
      uses_franquicia_tributaria: true,
    }),
    completeOnboarding: vi.fn(),
    listSgcDocuments: vi.fn().mockResolvedValue({
      data: [
        {
          id: 'doc-1',
          code: 'POL-01',
          title: 'Política de Calidad',
          version: 1,
          clause: 5,
          status: 'draft',
          updated_at: '2026-04-01T10:00:00Z',
        },
      ],
      meta: { total: 1, limit: 100, offset: 0 },
    }),
    createSgcDocument: vi.fn(),
    updateSgcDocument: vi.fn(),
    approveSgcDocument: vi.fn(),
    newSgcDocumentVersion: vi.fn(),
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

describe('Module 1: Onboarding & SGC Lista Maestra', () => {
  it('renders OnboardingPage 3-step stepper', () => {
    renderWithProviders(<OnboardingPage />);
    expect(screen.getByText(/Configuración Inicial de tu OTEC/i)).toBeInTheDocument();
    expect(screen.getByText('Modalidades y Operación SENCE')).toBeInTheDocument();
    expect(screen.getByText('Auditoría y Certificadora')).toBeInTheDocument();
    expect(screen.getByText('Marca y Firma del Director')).toBeInTheDocument();
  });

  it('renders SgcListPage with Lista Maestra documents', async () => {
    renderWithProviders(<SgcListPage />);
    expect(screen.getByText('Lista Maestra de Documentos y Registros')).toBeInTheDocument();
    expect(await screen.findByText('POL-01')).toBeInTheDocument();
    expect(screen.getByText('Política de Calidad')).toBeInTheDocument();
  });
});
