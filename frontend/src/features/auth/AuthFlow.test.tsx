import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '@/api/client';
import { Providers } from '@/app/providers';
import { AppRoutes } from '@/app/router';
import { sanitizeNextPath } from './LoginPage';
import type { GoogleIdConfiguration } from './useGoogleIdentityScript';

const mocks = vi.hoisted(() => ({
  authMe: vi.fn(),
  authRefresh: vi.fn(),
  authIssueNonce: vi.fn(),
  authGoogleLogin: vi.fn(),
  authBootstrapOrganization: vi.fn(),
  authLogout: vi.fn(),
  organizations: vi.fn(),
  getCurrentOrganization: vi.fn(),
  getSubscription: vi.fn(),
  getReadiness: vi.fn(),
  getKpiSummary: vi.fn(),
}));

vi.mock('@/api/endpoints', () => ({
  api: mocks,
}));

describe('Google OAuth 2.0 / OIDC + BFF JWT session flow', () => {
  let capturedGisConfig: GoogleIdConfiguration | null = null;
  const disableAutoSelectSpy = vi.fn();

  beforeEach(() => {
    vi.clearAllMocks();
    capturedGisConfig = null;
    window.google = {
      accounts: {
        id: {
          initialize: vi.fn((cfg: GoogleIdConfiguration) => {
            capturedGisConfig = cfg;
          }),
          renderButton: vi.fn((parent: HTMLElement) => {
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.textContent = 'Continuar con Google';
            parent.appendChild(btn);
          }),
          prompt: vi.fn(),
          disableAutoSelect: disableAutoSelectSpy,
          revoke: vi.fn(),
        },
      },
    };

    mocks.getSubscription.mockResolvedValue({
      organization_id: 'org-new',
      plan: 'trial',
      plan_name: 'Prueba Gratis',
      plan_status: 'trialing',
      price_uf: 0,
      uf_clp_rate: 38500,
      estimated_clp: 0,
      billing_provider: null,
      trial_starts_at: '2026-12-12T00:00:00Z',
      trial_ends_at: '2026-12-26T00:00:00Z',
      trial_days_remaining: 14,
      current_period_start: null,
      current_period_end: null,
      is_blocked: false,
      usage: { course_runs_used: 0, course_runs_limit: 2, users_used: 1, users_limit: 2 },
      capabilities: { annual_zip_export: false, custom_diploma_template: false },
      available_plans: [],
      recent_events: [],
    });
    mocks.getCurrentOrganization.mockResolvedValue({
      id: 'org-new',
      slug: 'capacitasur',
      legal_name: 'Capacita Sur SpA',
      brand_name: 'CapacitaSur',
      rut: '76.086.428-5',
      sence_code: 'OTEC-101',
      modalities: ['presencial'],
      team_size: '1-5',
      uses_franquicia_tributaria: true,
      certifying_body: 'Bureau Veritas',
      next_audit_date: null,
      onboarding_completed_at: null,
      plan: 'trial',
    });
  });

  it('sanitizes open-redirect next parameters safely', () => {
    expect(sanitizeNextPath(null)).toBe('/');
    expect(sanitizeNextPath('https://evil.example.com')).toBe('/');
    expect(sanitizeNextPath('//evil.example.com')).toBe('/');
    expect(sanitizeNextPath('/ingresar')).toBe('/');
    expect(sanitizeNextPath('/cursos?tab=1')).toBe('/cursos?tab=1');
  });

  it('redirects unauthenticated users to /ingresar, verifies Google credential with server nonce, bootstraps trial OTEC, and signs out cleanly', async () => {
    mocks.authMe.mockRejectedValueOnce(new ApiError(401, 'UNAUTHORIZED', 'No autenticado'));
    mocks.authRefresh.mockRejectedValueOnce(new ApiError(401, 'UNAUTHORIZED', 'Sin refresh'));
    mocks.authIssueNonce.mockResolvedValue({
      nonce: 'sha256-server-nonce-123',
      google_client_id: '692365065424-test.apps.googleusercontent.com',
      dev_auth_enabled: false,
    });

    mocks.authGoogleLogin.mockResolvedValue({
      user: {
        id: 'user-1',
        email: 'directora@gmail.com',
        full_name: 'Camila Soto',
        avatar_url: null,
        hosted_domain: null,
      },
      organizations: [],
      active_organization_id: null,
      needs_organization_setup: true,
      expires_in_seconds: 900,
    });

    const bootstrappedOrg = {
      id: 'org-new',
      slug: 'capacitasur',
      legal_name: 'Capacita Sur SpA',
      brand_name: 'CapacitaSur',
      rut: '76.086.428-5',
      sence_code: 'OTEC-101',
      role: 'owner' as const,
      plan: 'trial',
      plan_status: 'trialing',
    };
    mocks.organizations.mockResolvedValue([bootstrappedOrg]);
    mocks.authBootstrapOrganization.mockResolvedValue({
      user: {
        id: 'user-1',
        email: 'directora@gmail.com',
        full_name: 'Camila Soto',
        avatar_url: null,
        hosted_domain: null,
      },
      organizations: [bootstrappedOrg],
      active_organization_id: 'org-new',
      needs_organization_setup: false,
      expires_in_seconds: 900,
    });
    mocks.authLogout.mockResolvedValue({ ok: true });

    render(
      <Providers router={false}>
        <MemoryRouter initialEntries={['/cursos']}>
          <AppRoutes />
        </MemoryRouter>
      </Providers>,
    );

    // 1. Unauthenticated access redirects to /ingresar and binds GIS to server nonce
    expect(await screen.findByText('Ingresar a DOCOTEC')).toBeInTheDocument();
    await waitFor(() => {
      expect(capturedGisConfig).not.toBeNull();
    });
    expect(capturedGisConfig?.client_id).toBe('692365065424-test.apps.googleusercontent.com');
    expect(capturedGisConfig?.nonce).toBe('sha256-server-nonce-123');

    // 2. Simulate Google Identity Services returning a signed RS256 credential
    await act(async () => {
      capturedGisConfig?.callback({ credential: 'google.rs256.id.token' });
    });
    expect(mocks.authGoogleLogin).toHaveBeenCalledWith({ credential: 'google.rs256.id.token' });

    // 3. New user with 0 memberships is routed to /crear-otec
    fireEvent.click(await screen.findByRole('button', { name: /Trabajo en un OTEC/i }));
    expect(screen.queryByLabelText(/Razón Social del OTEC/i)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /Administrar mi OTEC/i }));
    expect(await screen.findByText('Registra tu OTEC')).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText(/Razón Social del OTEC/i), {
      target: { value: 'Capacita Sur SpA' },
    });
    fireEvent.change(screen.getByLabelText(/RUT del OTEC/i), {
      target: { value: '76086428-5' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Crear OTEC y continuar al SGC/i }));

    await waitFor(() => {
      expect(mocks.authBootstrapOrganization).toHaveBeenCalledWith({
        legal_name: 'Capacita Sur SpA',
        brand_name: null,
        rut: '76.086.428-5',
        sence_code: null,
      });
    });

    // 4. Routed into /onboarding inside authenticated AppShell
    expect(
      await screen.findByText(/Configuración Inicial de tu OTEC \(NCh 2728:2015\)/i),
    ).toBeInTheDocument();

    // 5. Sign out disables GIS auto-select (FedCM/One Tap loop prevention) and calls /auth/logout
    fireEvent.click(screen.getByRole('button', { name: /Cuenta de usuario/i }));
    fireEvent.click(await screen.findByText('Cerrar sesión'));

    await waitFor(() => {
      expect(disableAutoSelectSpy).toHaveBeenCalledTimes(1);
      expect(mocks.authLogout).toHaveBeenCalledTimes(1);
    });
    expect(await screen.findByText('Ingresar a DOCOTEC')).toBeInTheDocument();
  });
});
