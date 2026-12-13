import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { SubscriptionPage } from './SubscriptionPage';
import { PlanGatingBanner } from './PlanGatingBanner';
import { api } from '@/api/endpoints';
import type { SubscriptionStatus } from '@/domain/nch2728';

vi.mock('@/api/endpoints', () => ({
  api: {
    getSubscription: vi.fn(),
    createBillingCheckout: vi.fn(),
    organizations: vi.fn().mockResolvedValue([]),
  },
}));

const TRIAL_SUBSCRIPTION: SubscriptionStatus = {
  organization_id: 'org-1',
  plan: 'trial',
  plan_name: 'Prueba Gratis',
  plan_status: 'trialing',
  price_uf: 0.0,
  uf_clp_rate: 38500,
  estimated_clp: 0,
  billing_provider: null,
  trial_starts_at: '2026-04-01T12:00:00Z',
  trial_ends_at: '2026-04-15T12:00:00Z',
  trial_days_remaining: 9,
  current_period_start: null,
  current_period_end: null,
  is_blocked: false,
  usage: {
    course_runs_used: 1,
    course_runs_limit: 2,
    users_used: 1,
    users_limit: 2,
  },
  capabilities: {
    annual_zip_export: false,
    custom_diploma_template: false,
  },
  available_plans: [
    {
      plan: 'trial',
      name: 'Prueba Gratis',
      price_uf: 0.0,
      estimated_clp: 0,
      max_course_runs: 2,
      max_users: 2,
      annual_zip_export: false,
      custom_diploma_template: false,
      highlights: ['14 días gratis sin tarjeta', 'Hasta 2 cursos completos'],
    },
    {
      plan: 'base',
      name: 'Plan OTEC Base',
      price_uf: 1.5,
      estimated_clp: 57750,
      max_course_runs: 60,
      max_users: 2,
      annual_zip_export: false,
      custom_diploma_template: false,
      highlights: ['Hasta 60 ejecuciones de cursos/año', 'Sala de Auditoría'],
    },
    {
      plan: 'pro',
      name: 'Plan OTEC Pro',
      price_uf: 3.0,
      estimated_clp: 115500,
      max_course_runs: null,
      max_users: 8,
      annual_zip_export: true,
      custom_diploma_template: true,
      highlights: ['Ejecuciones de cursos ilimitadas', 'Archivo ZIP anual 1-clic'],
    },
  ],
  recent_events: [
    {
      id: 'evt-1',
      provider: 'flow',
      event_type: 'subscription.activated',
      plan: 'base',
      amount_uf: 1.5,
      amount_clp: 57750,
      status: 'processed',
      received_at: '2026-04-02T15:00:00Z',
    },
  ],
};

function renderWithProviders(ui: React.ReactElement, initialEntry = '/suscripcion') {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={[initialEntry]}>{ui}</MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('Module 6: Plan & Billing UI', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('renders current trial plan, usage limits, plan tiers, and initiates Mercado Pago checkout', async () => {
    vi.mocked(api.getSubscription).mockResolvedValue(TRIAL_SUBSCRIPTION);
    vi.mocked(api.createBillingCheckout).mockResolvedValue({
      checkout_id: 'chk_01JTEST',
      provider: 'mercado_pago',
      plan: 'pro',
      amount_uf: 3.0,
      amount_clp: 115500,
      checkout_url: 'https://www.mercadopago.cl/subscriptions/checkout?preapproval_id=123',
      expires_at: '2026-04-02T16:00:00Z',
    });

    renderWithProviders(<SubscriptionPage />);

    expect(await screen.findByText('1 / 2 cursos')).toBeInTheDocument();
    expect(screen.getByText('1 / 2 usuarios')).toBeInTheDocument();
    expect(screen.getByText('Plan OTEC Base')).toBeInTheDocument();
    expect(screen.getByText('Plan OTEC Pro')).toBeInTheDocument();
    expect(screen.getByText('subscription.activated')).toBeInTheDocument();

    // Open upgrade modal for Plan Pro
    fireEvent.click(screen.getByRole('button', { name: /Activar Plan Pro/i }));
    expect(await screen.findByText(/Activar o Mejorar Plan Folio OTEC/i)).toBeInTheDocument();

    // Select Mercado Pago gateway and submit
    fireEvent.click(screen.getByLabelText(/Mercado Pago Suscripciones/i));
    fireEvent.click(screen.getByRole('button', { name: /Continuar con Mercado Pago/i }));

    expect(await screen.findByText(/chk_01JTEST/i)).toBeInTheDocument();
    expect(api.createBillingCheckout).toHaveBeenCalledWith(
      expect.objectContaining({
        plan: 'pro',
        provider: 'mercado_pago',
      }),
    );

    const payLink = screen.getByRole('link', { name: /Ir a pagar en Mercado Pago/i });
    expect(payLink).toHaveAttribute(
      'href',
      'https://www.mercadopago.cl/subscriptions/checkout?preapproval_id=123',
    );
  });

  it('renders trial countdown banner and blocked expired trial banner', async () => {
    vi.mocked(api.getSubscription).mockResolvedValueOnce(TRIAL_SUBSCRIPTION);
    renderWithProviders(<PlanGatingBanner />);

    expect(
      await screen.findByText(/Prueba Gratis: te quedan 9 días y 1\/2 cursos disponibles/i),
    ).toBeInTheDocument();

    vi.mocked(api.getSubscription).mockResolvedValueOnce({
      ...TRIAL_SUBSCRIPTION,
      plan_status: 'expired',
      trial_days_remaining: 0,
      is_blocked: true,
    });
    renderWithProviders(<PlanGatingBanner />);

    expect(await screen.findByText(/Tu prueba gratuita finalizó/i)).toBeInTheDocument();
  });
});

it('distinguishes an authorized contract from a rejected installment', async () => {
  vi.mocked(api.getSubscription).mockResolvedValue({
    ...TRIAL_SUBSCRIPTION,
    recurring: {
      provider_id: '123',
      state: 'authorized',
      amount: 60000,
      next_charge: null,
      link: null,
      charges: [
        {
          payment: '1234',
          status: 'rejected',
          amount: 60000,
          due: '2026-09-01T15:00:00Z',
          paid: null,
          folio: null,
        },
      ],
    },
  });
  renderWithProviders(<SubscriptionPage />);
  expect(await screen.findByText(/Cobro rechazado/)).toBeVisible();
  expect(screen.getByText(/Renovación autorizada/)).toBeVisible();
});
