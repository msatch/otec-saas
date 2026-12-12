import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { RelatorsPage } from './RelatorsPage';
import { SuppliersPage } from './SuppliersPage';

vi.mock('@/api/endpoints', () => ({
  api: {
    listRelators: vi.fn().mockResolvedValue({
      data: [
        {
          id: 'rel-1',
          full_name: 'Carlos Muñoz',
          rut: '12.345.678-5',
          specialties: ['Excel', 'Power BI'],
          cv_key: 'orgs/1/cv.pdf',
          degrees_key: 'orgs/1/deg.pdf',
          contract_key: 'orgs/1/con.pdf',
          last_evaluated_at: '2026-03-10T10:00:00Z',
          status: 'habilitado',
        },
      ],
      meta: { total: 1, limit: 100, offset: 0 },
    }),
    listSuppliers: vi.fn().mockResolvedValue({
      data: [
        {
          id: 'sup-1',
          name: 'Salas Santiago SpA',
          rut: '76.123.456-K',
          category: 'Arriendo Salas',
          critical: true,
          last_score: 4.5,
          next_evaluation_on: '2026-12-01',
          renewal_status: 'vigente',
        },
      ],
      meta: { total: 1, limit: 100, offset: 0 },
    }),
  },
}));

function renderWithQuery(ui: React.ReactElement) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={qc}>{ui}</QueryClientProvider>);
}

describe('Module 3: Relators & Critical Suppliers', () => {
  it('renders RelatorsPage with Habilitado badge', async () => {
    renderWithQuery(<RelatorsPage />);
    expect(screen.getByText('Matriz de Competencias de Relatores')).toBeInTheDocument();
    expect(await screen.findByText('Carlos Muñoz')).toBeInTheDocument();
    expect(screen.getByText('Habilitado')).toBeInTheDocument();
  });

  it('renders SuppliersPage with renewal status badge', async () => {
    renderWithQuery(<SuppliersPage />);
    expect(screen.getByText('Proveedores Críticos')).toBeInTheDocument();
    expect(await screen.findByText('Salas Santiago SpA')).toBeInTheDocument();
    expect(screen.getByText('Vigente')).toBeInTheDocument();
  });
});
