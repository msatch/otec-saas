import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { AuditRoomPage } from '@/pages/public/AuditRoomPage';
import { ApiError } from '@/api/client';
import { api } from '@/api/endpoints';

vi.mock('@/api/endpoints', () => ({
  api: {
    publicGetAuditRoom: vi.fn(),
    publicUnlockAuditRoom: vi.fn(),
  },
}));

function renderAuditRoom() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={['/sala-auditoria/tok-audit']}>
        <Routes>
          <Route path="/sala-auditoria/:shareToken" element={<AuditRoomPage />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('AuditRoomPage (Public Zero-Login)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(api.publicGetAuditRoom).mockResolvedValue({
      otec_legal_name: 'OTEC Norte SpA',
      cycle_year: 2026,
      auditor_label: 'Auditoría Seguimiento SGS',
      expires_at: new Date(Date.now() + 60000).toISOString(),
      pin_required: true,
    });
  });

  it('hides access when room metadata has already expired', async () => {
    vi.mocked(api.publicGetAuditRoom).mockResolvedValueOnce({
      otec_legal_name: 'Expired',
      cycle_year: 2026,
      auditor_label: 'Expired',
      expires_at: new Date(Date.now() - 1000).toISOString(),
      pin_required: true,
    });
    renderAuditRoom();
    expect(await screen.findByText(/ha expirado/)).toBeVisible();
    expect(screen.queryByLabelText(/PIN de acceso/)).toBeNull();
  });

  it('shows clear 403 INVALID_PIN and 429 RATE_LIMITED errors', async () => {
    vi.mocked(api.publicUnlockAuditRoom)
      .mockRejectedValueOnce(new ApiError(403, 'INVALID_PIN', 'PIN incorrecto'))
      .mockRejectedValueOnce(new ApiError(429, 'RATE_LIMITED', 'Too many attempts'));

    renderAuditRoom();

    expect(await screen.findByText('OTEC Norte SpA')).toBeInTheDocument();
    const pinInput = screen.getByLabelText(/PIN de acceso/i);
    fireEvent.change(pinInput, { target: { value: '123456' } });
    fireEvent.click(screen.getByRole('button', { name: /Ingresar a Sala de Auditoría/i }));

    expect(await screen.findByText(/403 INVALID_PIN/i)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Ingresar a Sala de Auditoría/i }));
    expect(await screen.findByText(/429 RATE_LIMITED/i)).toBeInTheDocument();
  });
});
