import { paymentLabel } from '@/domain/paymentLabels';
import { useEffect, useState, type FormEvent } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Alert,
  Box,
  Button,
  Chip,
  Divider,
  Grid,
  LinearProgress,
  List,
  ListItem,
  ListItemIcon,
  ListItemText,
  Paper,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  TextField,
  Tooltip,
  Typography,
} from '@mui/material';
import CheckIcon from '@mui/icons-material/Check';
import WorkspacePremiumOutlinedIcon from '@mui/icons-material/WorkspacePremiumOutlined';
import ReceiptLongOutlinedIcon from '@mui/icons-material/ReceiptLongOutlined';
import { api } from '@/api/endpoints';
import { ApiError, apiData } from '@/api/client';
import { useTenant } from '@/app/TenantContext';
import type { AvailablePlan, BillingProvider, PlanTier } from '@/domain/nch2728';
import { formatRut } from '@/domain/rut';
import { PLAN_STATUS_DISPLAY } from '@/domain/statusLabels';
import { PageHeader } from '@/components/ui/PageHeader';
import { EmptyState } from '@/components/ui/EmptyState';
import { SectionSkeleton } from '@/components/ui/LoadingSkeleton';
import { monoSx, tabularSx, tokens } from '@/theme/tokens';
import { UpgradePlanDialog, formatClp, formatUf } from './UpgradePlanDialog';

const PROVIDER_LABELS: Record<BillingProvider, string> = {
  flow: 'Flow.cl',
  mercado_pago: 'Mercado Pago',
};

const EVENT_STATUS_META: Record<
  'processed' | 'ignored' | 'failed',
  { label: string; color: 'success' | 'default' | 'error' }
> = {
  processed: { label: 'Procesado', color: 'success' },
  ignored: { label: 'Ignorado', color: 'default' },
  failed: { label: 'Fallido', color: 'error' },
};

const FALLBACK_AVAILABLE_PLANS: AvailablePlan[] = [
  {
    plan: 'trial',
    name: 'Prueba Gratis',
    price_uf: 0.0,
    estimated_clp: 0,
    max_course_runs: 2,
    max_users: 2,
    annual_zip_export: false,
    custom_diploma_template: false,
    highlights: [
      '14 días gratis sin tarjeta',
      'Hasta 2 cursos completos',
      'Encuestas QR y diplomas automáticos',
    ],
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
    highlights: [
      'Hasta 60 ejecuciones de cursos/año',
      'Relatores ilimitados y Sala de Auditoría',
      'Hasta 2 usuarios internos',
    ],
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
    highlights: [
      'Ejecuciones de cursos ilimitadas',
      'Hasta 8 usuarios internos',
      'Archivo ZIP anual 1-clic y plantillas personalizadas',
    ],
  },
];

function formatDate(iso?: string | null): string {
  if (!iso) return '—';
  return new Date(iso).toLocaleDateString('es-CL');
}

export function SubscriptionPage() {
  const queryClient = useQueryClient();
  const [searchParams] = useSearchParams();
  const { activeOrganization, activeOrganizationId, canManageBilling } = useTenant();
  const [upgradeOpen, setUpgradeOpen] = useState(false);
  const [upgradeTargetPlan, setUpgradeTargetPlan] = useState<'base' | 'pro'>('base');
  const [billingRut, setBillingRut] = useState('');
  const [billingLegalName, setBillingLegalName] = useState('');
  const [billingGiro, setBillingGiro] = useState('');
  const [address, setAddress] = useState('');
  const [municipality, setMunicipality] = useState('');
  const [city, setCity] = useState('');
  const [billingEmail, setBillingEmail] = useState('');
  const [invoiceSaved, setInvoiceSaved] = useState(false);

  const checkoutReturn = searchParams.get('checkout');

  const subQuery = useQuery({
    queryKey: ['billing-subscription', activeOrganizationId],
    queryFn: () => api.getSubscription(),
    enabled: canManageBilling,
    refetchInterval: (q) =>
      checkoutReturn === 'pending' &&
      q.state.data?.plan_status !== 'active' &&
      q.state.dataUpdateCount < 20
        ? 6000
        : false,
  });

  useEffect(() => {
    if (checkoutReturn === 'pending') {
      void queryClient.invalidateQueries({ queryKey: ['billing-subscription'] });
    }
  }, [checkoutReturn, queryClient]);

  const openUpgrade = (target: 'base' | 'pro') => {
    setUpgradeTargetPlan(target);
    setUpgradeOpen(true);
  };

  const sub = subQuery.data;
  const recurring = sub?.recurring;
  const cancel = useMutation({
    mutationFn: () =>
      apiData('/billing/cancel', { method: 'POST', body: { provider_id: recurring?.provider_id } }),
  });

  useEffect(() => {
    if (!sub) return;
    setBillingRut(sub.invoice_details?.billing_rut ?? activeOrganization?.rut ?? '');
    setBillingLegalName(
      sub.invoice_details?.billing_legal_name ?? activeOrganization?.legal_name ?? '',
    );
    setBillingGiro(sub.invoice_details?.billing_giro ?? '');
    setAddress(sub.invoice_details?.billing_address ?? '');
    setMunicipality(sub.invoice_details?.billing_municipality ?? '');
    setCity(sub.invoice_details?.billing_city ?? '');
    setBillingEmail(sub.invoice_details?.billing_email ?? '');
  }, [sub, activeOrganization]);

  const invoiceMutation = useMutation({
    mutationFn: () =>
      api.updateBillingInvoiceDetails({
        billing_rut: formatRut(billingRut),
        billing_legal_name: billingLegalName.trim(),
        billing_giro: billingGiro.trim() || null,
        billing_address: address.trim(),
        billing_municipality: municipality.trim(),
        billing_city: city.trim(),
        billing_email: billingEmail.trim(),
      }),
    onSuccess: () => {
      setInvoiceSaved(true);
      void queryClient.invalidateQueries({ queryKey: ['billing-subscription'] });
      window.setTimeout(() => setInvoiceSaved(false), 3000);
    },
  });

  const handleSaveInvoice = (e: FormEvent) => {
    e.preventDefault();
    setInvoiceSaved(false);
    invoiceMutation.mutate();
  };
  const plans: AvailablePlan[] =
    sub && sub.available_plans.length > 0 ? sub.available_plans : FALLBACK_AVAILABLE_PLANS;

  const courseUsagePct =
    sub && sub.usage.course_runs_limit
      ? Math.min(100, Math.round((sub.usage.course_runs_used / sub.usage.course_runs_limit) * 100))
      : 0;
  const userUsagePct =
    sub && sub.usage.users_limit > 0
      ? Math.min(100, Math.round((sub.usage.users_used / sub.usage.users_limit) * 100))
      : 0;

  return (
    <Stack spacing={3}>
      <PageHeader
        title="Plan y Suscripción"
        subtitle={
          activeOrganization
            ? `Suscripción independiente de ${activeOrganization.brand_name || activeOrganization.legal_name} (RUT ${activeOrganization.rut}). Pagos mensuales con Mercado Pago (monto fijo en CLP al contratar).`
            : 'Administra el plan de tu OTEC, límites de ejecuciones SENCE y pagos mensuales con Mercado Pago (monto fijo en CLP al contratar).'
        }
      />

      {recurring && (
        <Paper variant="outlined" sx={{ p: 3 }}>
          <Stack spacing={2}>
            <Typography variant="h6">Cobro automático · Mercado Pago</Typography>
            <Typography>
              {paymentLabel(recurring.state)} · {recurring.amount.toLocaleString('es-CL')} CLP al
              mes{' '}
              {recurring.next_charge && recurring.state !== 'cancelled'
                ? '· Próximo cobro ' + new Date(recurring.next_charge).toLocaleDateString('es-CL')
                : ''}
            </Typography>
            {recurring.link && (
              <Button href={recurring.link} variant="contained">
                Completar autorización
              </Button>
            )}
            {recurring.provider_id && recurring.state !== 'cancelled' && (
              <Button
                disabled={cancel.isPending || cancel.isSuccess}
                onClick={() => {
                  if (
                    confirm(
                      '¿Cancelar los próximos cobros de este OTEC? Mantendrás acceso hasta el fin del período pagado.',
                    )
                  )
                    cancel.mutate();
                }}
              >
                Cancelar renovación
              </Button>
            )}
            {cancel.isSuccess && (
              <Alert severity="info">
                Solicitud recibida. Actualiza en un minuto para verificar la cancelación.
              </Alert>
            )}
            {cancel.isError && (
              <Alert severity="error">
                No se pudo confirmar la cancelación. Verifica tu suscripción en Mercado Pago.
              </Alert>
            )}
            {recurring.charges.map((x) => (
              <Typography key={x.payment ?? x.due}>
                {new Date(x.due).toLocaleDateString('es-CL')} · {x.amount.toLocaleString('es-CL')}{' '}
                CLP · {paymentLabel(x.status)}
                {x.attempts ? ' · Reintentos: ' + x.attempts : ''}
                {x.refunded
                  ? ' · Devolución: ' + x.refunded.toLocaleString('es-CL') + ' CLP'
                  : ''}{' '}
                {x.folio ? '· DTE Nº ' + x.folio : ''}
              </Typography>
            ))}
          </Stack>
        </Paper>
      )}
      {checkoutReturn === 'pending' && sub?.plan_status !== 'active' && (
        <Alert severity="info">
          ¡Recibimos tu retorno desde la pasarela de pago! Tu suscripción se activará
          automáticamente en cuanto se confirme la notificación del pago.
        </Alert>
      )}

      {subQuery.isLoading ? (
        <SectionSkeleton lines={3} />
      ) : subQuery.isError || !sub ? (
        <Alert severity="error">
          No se pudo cargar la información de suscripción del OTEC. Intenta recargar la página.
        </Alert>
      ) : (
        <>
          {sub.is_blocked && (
            <Alert
              severity="error"
              action={
                canManageBilling ? (
                  <Button
                    color="inherit"
                    size="small"
                    variant="outlined"
                    sx={{ borderColor: 'currentColor', flexShrink: 0 }}
                    onClick={() => openUpgrade('base')}
                  >
                    Activar ahora
                  </Button>
                ) : undefined
              }
            >
              Tu prueba gratuita ha finalizado o tu suscripción está inactiva. Puedes consultar tus
              evidencias históricas, pero debes activar Plan Base o Plan Pro para crear nuevos
              cursos, emitir diplomas o generar Salas de Auditoría.
            </Alert>
          )}

          {/* Current Plan Summary & Usage */}
          <Paper variant="outlined" sx={{ p: { xs: 2.5, sm: 3 } }}>
            <Stack spacing={2.5}>
              <Stack
                direction={{ xs: 'column', md: 'row' }}
                justifyContent="space-between"
                alignItems={{ xs: 'flex-start', md: 'center' }}
                spacing={2}
              >
                <Stack spacing={0.5}>
                  <Stack
                    direction="row"
                    spacing={1.25}
                    alignItems="center"
                    flexWrap="wrap"
                    useFlexGap
                  >
                    <WorkspacePremiumOutlinedIcon color="primary" />
                    <Typography variant="h5" fontWeight={700}>
                      {sub.plan_name}
                    </Typography>
                    <Chip
                      size="small"
                      label={PLAN_STATUS_DISPLAY[sub.plan_status].label}
                      color={PLAN_STATUS_DISPLAY[sub.plan_status].color}
                    />
                    {sub.billing_provider && (
                      <Chip
                        size="small"
                        variant="outlined"
                        label={PROVIDER_LABELS[sub.billing_provider]}
                      />
                    )}
                  </Stack>
                  <Typography variant="body2" color="text.secondary" sx={tabularSx}>
                    {sub.plan === 'trial'
                      ? `Período de prueba: ${sub.trial_days_remaining} días restantes (vence el ${formatDate(sub.trial_ends_at)}).`
                      : sub.current_period_end
                        ? `Ciclo vigente hasta el ${formatDate(sub.current_period_end)}.`
                        : 'Suscripción mensual indexada en UF.'}
                  </Typography>
                </Stack>

                <Stack alignItems={{ xs: 'flex-start', md: 'flex-end' }} spacing={0.25}>
                  <Typography variant="h4" sx={tabularSx}>
                    {sub.price_uf === 0 ? 'Gratis (14 días)' : formatUf(sub.price_uf)}
                  </Typography>
                  <Typography variant="caption" color="text.secondary" sx={tabularSx}>
                    {sub.price_uf === 0
                      ? 'Sin tarjeta de crédito'
                      : `≈ ${formatClp(sub.estimated_clp)} / mes (UF = ${formatClp(sub.uf_clp_rate)})`}
                  </Typography>
                </Stack>
              </Stack>

              <Divider />

              {/* Usage Bars */}
              <Box
                sx={{
                  display: 'grid',
                  gridTemplateColumns: { xs: '1fr', md: 'repeat(2, 1fr)' },
                  gap: 3,
                }}
              >
                <Box>
                  <Stack direction="row" justifyContent="space-between" sx={{ mb: 0.75 }}>
                    <Typography variant="subtitle2">
                      Ejecuciones de cursos ({sub.plan === 'trial' ? 'en prueba' : 'año actual'})
                    </Typography>
                    <Typography variant="body2" fontWeight={600} sx={tabularSx}>
                      {sub.usage.course_runs_limit != null
                        ? `${sub.usage.course_runs_used} / ${sub.usage.course_runs_limit} cursos`
                        : `${sub.usage.course_runs_used} cursos (Ilimitado)`}
                    </Typography>
                  </Stack>
                  {sub.usage.course_runs_limit != null ? (
                    <LinearProgress
                      variant="determinate"
                      value={courseUsagePct}
                      color={
                        courseUsagePct >= 100
                          ? 'error'
                          : courseUsagePct >= 80
                            ? 'warning'
                            : 'primary'
                      }
                    />
                  ) : (
                    <LinearProgress
                      variant="determinate"
                      value={100}
                      color="success"
                      sx={{ opacity: 0.45 }}
                    />
                  )}
                </Box>

                <Box>
                  <Stack direction="row" justifyContent="space-between" sx={{ mb: 0.75 }}>
                    <Typography variant="subtitle2">Usuarios internos del OTEC</Typography>
                    <Typography variant="body2" fontWeight={600} sx={tabularSx}>
                      {sub.usage.users_used} / {sub.usage.users_limit} usuarios
                    </Typography>
                  </Stack>
                  <LinearProgress
                    variant="determinate"
                    value={userUsagePct}
                    color={userUsagePct >= 100 ? 'warning' : 'primary'}
                  />
                </Box>
              </Box>
            </Stack>
          </Paper>

          {/* Plan Comparison Cards */}
          <Box>
            <Typography variant="h6" sx={{ mb: 1.5 }}>
              Planes Disponibles (NCh 2728:2015)
            </Typography>
            <Box
              sx={{
                display: 'grid',
                gridTemplateColumns: { xs: '1fr', md: 'repeat(3, 1fr)' },
                gap: 2,
              }}
            >
              {plans.map((planItem) => {
                const isCurrent = sub.plan === planItem.plan;
                const isPaid = planItem.plan === 'base' || planItem.plan === 'pro';
                const targetPaidPlan: 'base' | 'pro' = planItem.plan === 'pro' ? 'pro' : 'base';

                return (
                  <Paper
                    key={planItem.plan}
                    variant="outlined"
                    sx={{
                      p: 2.5,
                      display: 'flex',
                      flexDirection: 'column',
                      justifyContent: 'space-between',
                      borderColor: isCurrent ? tokens.colors.brand.main : tokens.colors.border,
                      bgcolor: isCurrent ? '#FCFDFE' : tokens.colors.surface,
                    }}
                  >
                    <Box>
                      <Stack
                        direction="row"
                        justifyContent="space-between"
                        alignItems="center"
                        sx={{ mb: 1 }}
                      >
                        <Typography variant="h6">{planItem.name}</Typography>
                        {isCurrent && <Chip size="small" label="Plan actual" color="primary" />}
                      </Stack>

                      <Typography variant="h4" color="primary" sx={tabularSx}>
                        {planItem.price_uf === 0 ? '0 UF' : formatUf(planItem.price_uf)}
                      </Typography>
                      <Typography
                        variant="caption"
                        color="text.secondary"
                        display="block"
                        sx={{ ...tabularSx, mb: 2, mt: 0.25 }}
                      >
                        {planItem.price_uf === 0
                          ? 'Prueba 14 días / hasta 2 cursos'
                          : `≈ ${formatClp(planItem.estimated_clp)} / mes`}
                      </Typography>

                      <List dense disablePadding>
                        {planItem.highlights.map((hl) => (
                          <ListItem
                            key={hl}
                            disableGutters
                            sx={{ py: 0.4, alignItems: 'flex-start' }}
                          >
                            <ListItemIcon sx={{ minWidth: 26, mt: 0.35 }}>
                              <CheckIcon fontSize="small" color="success" />
                            </ListItemIcon>
                            <ListItemText
                              primary={hl}
                              primaryTypographyProps={{ variant: 'body2' }}
                            />
                          </ListItem>
                        ))}
                      </List>
                    </Box>

                    <Box sx={{ mt: 2.5 }}>
                      {isPaid ? (
                        <Tooltip
                          title={
                            !canManageBilling
                              ? 'Solo el Director (owner) o Administrador puede cambiar de plan'
                              : ''
                          }
                        >
                          <span>
                            <Button
                              variant={isCurrent && !sub.is_blocked ? 'outlined' : 'contained'}
                              fullWidth
                              disabled={
                                !canManageBilling || (isCurrent && sub.plan_status === 'active')
                              }
                              onClick={() => openUpgrade(targetPaidPlan)}
                            >
                              {isCurrent && sub.plan_status === 'active'
                                ? 'Plan activo'
                                : planItem.plan === 'pro'
                                  ? 'Activar Plan Pro'
                                  : 'Activar Plan Base'}
                            </Button>
                          </span>
                        </Tooltip>
                      ) : (
                        <Button variant="outlined" fullWidth disabled>
                          {isCurrent ? 'En prueba actual' : 'Solo para OTECs nuevos'}
                        </Button>
                      )}
                    </Box>
                  </Paper>
                );
              })}
            </Box>
          </Box>

          {/* Recent Billing Events */}
          <Paper variant="outlined" sx={{ overflow: 'hidden' }}>
            <Box sx={{ px: { xs: 2.5, sm: 3 }, py: 2 }}>
              <Typography variant="h6">Historial de Eventos de Facturación</Typography>
            </Box>
            <Divider />
            {sub.recent_events.length === 0 ? (
              <EmptyState
                icon={<ReceiptLongOutlinedIcon fontSize="small" />}
                title="Sin cobros ni eventos de facturación registrados"
                description="Cuando actives o renueves tu plan con Mercado Pago (monto fijo en CLP al contratar), cada comprobante quedará registrado aquí."
                compact
              />
            ) : (
              <TableContainer>
                <Table size="small">
                  <TableHead>
                    <TableRow>
                      <TableCell>Fecha</TableCell>
                      <TableCell>Pasarela</TableCell>
                      <TableCell>Evento</TableCell>
                      <TableCell>Plan</TableCell>
                      <TableCell>Monto</TableCell>
                      <TableCell>Estado</TableCell>
                    </TableRow>
                  </TableHead>
                  <TableBody>
                    {sub.recent_events.map((ev) => {
                      const planLabel: Record<PlanTier, string> = {
                        trial: 'Prueba',
                        base: 'Plan Base',
                        pro: 'Plan Pro',
                      };
                      const statusMeta = EVENT_STATUS_META[ev.status];
                      return (
                        <TableRow key={ev.id} hover>
                          <TableCell sx={tabularSx}>
                            {new Date(ev.received_at).toLocaleString('es-CL')}
                          </TableCell>
                          <TableCell>{PROVIDER_LABELS[ev.provider]}</TableCell>
                          <TableCell sx={{ ...monoSx, fontSize: '0.75rem' }}>
                            {ev.event_type}
                          </TableCell>
                          <TableCell>{ev.plan ? planLabel[ev.plan] : '—'}</TableCell>
                          <TableCell sx={tabularSx}>
                            {ev.amount_clp != null
                              ? formatClp(ev.amount_clp)
                              : ev.amount_uf != null
                                ? `${ev.amount_uf} UF`
                                : '—'}
                          </TableCell>
                          <TableCell>
                            <Chip size="small" label={statusMeta.label} color={statusMeta.color} />
                          </TableCell>
                        </TableRow>
                      );
                    })}
                  </TableBody>
                </Table>
              </TableContainer>
            )}
          </Paper>

          <Paper variant="outlined" sx={{ p: 3 }}>
            <Stack spacing={2} component="form" onSubmit={handleSaveInvoice}>
              <Box>
                <Typography variant="subtitle1" fontWeight={700}>
                  Datos de Facturación Electrónica (SII)
                </Typography>
                <Typography variant="body2" color="text.secondary">
                  Cada OTEC recibe su propia Factura Electrónica asociada a su RUT.
                </Typography>
              </Box>
              {invoiceSaved && (
                <Alert severity="success">Datos de facturación guardados correctamente.</Alert>
              )}
              {invoiceMutation.isError && (
                <Alert severity="error">
                  {invoiceMutation.error instanceof ApiError
                    ? invoiceMutation.error.message
                    : 'No se pudieron guardar los datos de facturación.'}
                </Alert>
              )}
              <Grid container spacing={2}>
                <Grid item xs={12} sm={4}>
                  <TextField
                    label="RUT de facturación"
                    value={billingRut}
                    onChange={(e) => setBillingRut(formatRut(e.target.value))}
                    disabled={!canManageBilling}
                    InputProps={{ sx: monoSx }}
                    size="small"
                    fullWidth
                    required
                  />
                </Grid>
                <Grid item xs={12} sm={8}>
                  <TextField
                    label="Razón Social"
                    value={billingLegalName}
                    onChange={(e) => setBillingLegalName(e.target.value)}
                    disabled={!canManageBilling}
                    size="small"
                    fullWidth
                    required
                  />
                </Grid>
                <Grid item xs={12} sm={6}>
                  <TextField
                    label="Giro (ej: Capacitación)"
                    value={billingGiro}
                    onChange={(e) => setBillingGiro(e.target.value)}
                    disabled={!canManageBilling}
                    size="small"
                    fullWidth
                  />
                </Grid>
                <Grid item xs={12} sm={6}>
                  <TextField
                    label="Correo recepción DTE"
                    type="email"
                    value={billingEmail}
                    onChange={(e) => setBillingEmail(e.target.value)}
                    disabled={!canManageBilling}
                    size="small"
                    fullWidth
                    required
                  />
                </Grid>
                <Grid item xs={12} sm={4}>
                  <TextField
                    label="Dirección"
                    value={address}
                    onChange={(e) => setAddress(e.target.value)}
                    fullWidth
                    required
                    size="small"
                  />
                </Grid>
                <Grid item xs={12} sm={4}>
                  <TextField
                    label="Comuna"
                    value={municipality}
                    onChange={(e) => setMunicipality(e.target.value)}
                    fullWidth
                    required
                    size="small"
                  />
                </Grid>
                <Grid item xs={12} sm={4}>
                  <TextField
                    label="Ciudad"
                    value={city}
                    onChange={(e) => setCity(e.target.value)}
                    fullWidth
                    required
                    size="small"
                  />
                </Grid>
              </Grid>
              {canManageBilling && (
                <Box>
                  <Button
                    type="submit"
                    variant="outlined"
                    size="small"
                    disabled={invoiceMutation.isPending}
                  >
                    {invoiceMutation.isPending ? 'Guardando…' : 'Guardar datos de facturación'}
                  </Button>
                </Box>
              )}
            </Stack>
          </Paper>

          <UpgradePlanDialog
            open={upgradeOpen}
            onClose={() => setUpgradeOpen(false)}
            initialPlan={upgradeTargetPlan}
            availablePlans={plans}
            ufClpRate={sub.uf_clp_rate}
            currentPlan={sub.plan}
            canManageBilling={canManageBilling}
          />
        </>
      )}
    </Stack>
  );
}
