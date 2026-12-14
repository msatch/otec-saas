import { it, expect, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { Platform } from './Platform';
import { apiData } from '@/api/client';
vi.mock('./AuthContext', () => ({ useAuth: () => ({ user: { id: 'u' } }) }));
vi.mock('@/api/client', () => ({ apiData: vi.fn() }));
vi.mock('@simplewebauthn/browser', () => ({ startAuthentication: vi.fn().mockResolvedValue({}) }));
it('shows revenue, acquisition, operational issues and export after verifying the operator', async () => {
  const report = {
    series: [{ month: '2026-12', income: 52000, customers: 2 }],
    metrics: { conversion: 25, churn: null },
    rows: [],
  };
  vi.mocked(apiData)
    .mockResolvedValueOnce({ publicKey: {} })
    .mockResolvedValueOnce(true)
    .mockResolvedValueOnce(report)
    .mockResolvedValueOnce({
      ...report,
      rows: [{ issue: 'Pago rechazado', legal_name: 'Piloto' }],
    });
  render(<Platform />);
  expect(screen.queryByText('Ingresos mensuales (CLP)')).toBeNull();
  fireEvent.click(screen.getByText(/Verificar con llave/));
  expect(await screen.findByText('Ingresos mensuales (CLP)')).toBeInTheDocument();
  expect(screen.getByText('Conversión de prueba (%)')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('tab', { name: 'Incidencias' }));
  expect(await screen.findByText('Pago rechazado')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: /Exportar CSV/ })).toBeEnabled();
});
