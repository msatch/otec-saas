import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MyOtecsHubPage } from './MyOtecsHubPage';
import { ProfilePage } from './ProfilePage';
import { TeamPage } from '@/features/team/TeamPage';
import { AuthProvider } from '@/app/AuthContext';
import { TenantProvider } from '@/app/TenantContext';
import { setTenant } from '@/api/client';
import { api } from '@/api/endpoints';
import type { AuthSessionResponse, OrganizationSummary, TeamOverview } from '@/domain/nch2728';

vi.mock('@/api/endpoints', () => ({
  api: {
    authMe: vi.fn(),
    organizations: vi.fn(),
    updateProfile: vi.fn(),
    listTeam: vi.fn(),
    inviteTeamMember: vi.fn(),
    updateTeamMemberRole: vi.fn(),
    removeTeamMember: vi.fn(),
    transferOwnership: vi.fn(),
  },
}));

const ORGS: OrganizationSummary[] = [
  {
    id: 'org-owned-1',
    slug: 'otec-principal',
    legal_name: 'Capacitación Principal SpA',
    brand_name: 'OTEC Principal',
    rut: '76.123.456-0',
    role: 'owner',
    plan: 'base',
    plan_status: 'active',
  },
  {
    id: 'org-owned-2',
    slug: 'otec-secundaria',
    legal_name: 'Capacitación Secundaria SpA',
    brand_name: 'OTEC Secundaria',
    rut: '77.987.654-3',
    role: 'owner',
    plan: 'base',
    plan_status: 'pending_payment',
  },
  {
    id: 'org-client-1',
    slug: 'otec-cliente',
    legal_name: 'Cliente Asesorado Ltda.',
    brand_name: 'Cliente OTEC',
    rut: '78.111.222-4',
    role: 'consultant',
    plan: 'pro',
    plan_status: 'active',
  },
];

const SESSION: AuthSessionResponse = {
  user: {
    id: 'user-1',
    email: 'directora@otec.cl',
    full_name: 'Camila Soto',
    avatar_url: null,
    hosted_domain: null,
    phone: '+56 9 8888 7777',
    onboarding_intent: 'otec_owner',
    notification_prefs: { email_reminders: true },
  },
  organizations: ORGS,
  active_organization_id: 'org-owned-1',
  needs_organization_setup: false,
  expires_in_seconds: 900,
};

const TEAM: TeamOverview = {
  plan: 'base',
  internal_seats_used: 2,
  internal_seats_limit: 2,
  consultant_count: 1,
  members: [
    {
      id: 'mem-owner',
      organization_id: 'org-owned-1',
      user_id: 'user-1',
      email: 'directora@otec.cl',
      full_name: 'Camila Soto',
      avatar_url: null,
      role: 'owner',
      is_pending: false,
      created_at: '2026-01-10T10:00:00Z',
    },
    {
      id: 'mem-admin',
      organization_id: 'org-owned-1',
      user_id: 'user-2',
      email: 'admin@otec.cl',
      full_name: 'Rodrigo Pérez',
      avatar_url: null,
      role: 'admin',
      is_pending: false,
      created_at: '2026-01-11T10:00:00Z',
    },
    {
      id: 'mem-consultant',
      organization_id: 'org-owned-1',
      user_id: 'user-3',
      email: 'consultor@nch2728.cl',
      full_name: null,
      avatar_url: null,
      role: 'consultant',
      is_pending: true,
      created_at: '2026-01-12T10:00:00Z',
    },
  ],
};

function renderWithProviders(initialEntry: string) {
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={[initialEntry]}>
        <AuthProvider>
          <TenantProvider>
            <Routes>
              <Route path="/mis-otecs" element={<MyOtecsHubPage />} />
              <Route path="/perfil" element={<ProfilePage />} />
              <Route path="/equipo" element={<TeamPage />} />
              <Route path="/suscripcion" element={<div>Vista Suscripción</div>} />
              <Route path="/" element={<div>Dashboard OTEC</div>} />
            </Routes>
          </TenantProvider>
        </AuthProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('Personal Profile, Multi-OTEC Hub & Team Management', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    setTenant('org-owned-1');
    vi.mocked(api.authMe).mockResolvedValue(SESSION);
    vi.mocked(api.organizations).mockResolvedValue(ORGS);
    vi.mocked(api.listTeam).mockResolvedValue(TEAM);
  });

  it('groups owned and consultant OTECs in /mis-otecs and routes pending_payment to /suscripcion', async () => {
    renderWithProviders('/mis-otecs');

    expect(await screen.findByText('OTECs que administro o integro (2)')).toBeInTheDocument();
    expect(screen.getByText('OTECs que asesoro como Consultor NCh 2728 (1)')).toBeInTheDocument();
    expect(screen.getByText('OTEC Principal')).toBeInTheDocument();
    expect(screen.getByText('OTEC Secundaria')).toBeInTheDocument();
    expect(screen.getByText('Cliente OTEC')).toBeInTheDocument();

    const activateBtn = screen.getByRole('button', { name: /Activar plan/i });
    fireEvent.click(activateBtn);

    expect(await screen.findByText('Vista Suscripción')).toBeInTheDocument();
  });

  it('displays seat usage, invites a free consultant, and confirms ownership transfer in /equipo', async () => {
    vi.mocked(api.inviteTeamMember).mockResolvedValue({
      id: 'mem-new',
      organization_id: 'org-owned-1',
      user_id: 'user-4',
      email: 'nuevo@consultor.cl',
      full_name: null,
      avatar_url: null,
      role: 'consultant',
      is_pending: true,
      created_at: '2026-02-01T10:00:00Z',
    });
    vi.mocked(api.transferOwnership).mockResolvedValue({ ok: true });

    renderWithProviders('/equipo');

    expect(await screen.findByText('2 / 2 usuarios internos')).toBeInTheDocument();
    expect(screen.getByText(/1 consultor\(es\) · Ilimitados gratis/i)).toBeInTheDocument();

    // Invite member dialog
    fireEvent.click(screen.getByRole('button', { name: /Invitar miembro/i }));
    fireEvent.change(screen.getByLabelText(/Correo electrónico/i), {
      target: { value: 'nuevo@consultor.cl' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Enviar invitación/i }));

    await waitFor(() => {
      expect(api.inviteTeamMember).toHaveBeenCalledWith({
        email: 'nuevo@consultor.cl',
        role: 'quality_coordinator',
      });
    });

    // Ownership transfer confirmation for active admin
    const transferBtn = screen.getByLabelText('Transferir propiedad a admin@otec.cl');
    fireEvent.click(transferBtn);
    expect(await screen.findByText('Transferir propiedad del OTEC')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Confirmar transferencia/i }));

    await waitFor(() => {
      expect(api.transferOwnership).toHaveBeenCalledWith({
        target_membership_id: 'mem-admin',
      });
    });
  });

  it('updates personal profile details in /perfil', async () => {
    vi.mocked(api.updateProfile).mockResolvedValue({
      ...SESSION,
      user: { ...SESSION.user, full_name: 'Camila Soto Vergara' },
    });

    renderWithProviders('/perfil');

    const nameInput = await screen.findByDisplayValue('Camila Soto');
    fireEvent.change(nameInput, { target: { value: 'Camila Soto Vergara' } });
    fireEvent.click(screen.getByRole('button', { name: /Guardar cambios/i }));

    await waitFor(() => {
      expect(api.updateProfile).toHaveBeenCalledWith({
        full_name: 'Camila Soto Vergara',
        phone: '+56 9 8888 7777',
        onboarding_intent: 'otec_owner',
        notification_prefs: { email_reminders: true },
      });
    });
    expect(await screen.findByText('Perfil actualizado correctamente.')).toBeInTheDocument();
  });
});
