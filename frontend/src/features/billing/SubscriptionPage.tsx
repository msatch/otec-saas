import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Alert,
  Box,
  Button,
  Chip,
  CircularProgress,
  Divider,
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
  Tooltip,
  Typography,
} from '@mui/material';
import CheckIcon from '@mui/icons-material/Check';
import WorkspacePremiumIcon from '@mui/icons-material/WorkspacePremium';
import { api } from '@/api/endpoints';
import { useTenant } from '@/app/TenantContext';
import type { AvailablePlan, BillingProvider, PlanStatus, PlanTier } from '@/domain/nch2728';
import { UpgradePlanDialog, formatClp, formatUf } from './UpgradePlanDialog';

const PLAN_STATUS_META: Record<
  PlanStatus,
  { label: string; color: 'info' | 'success' | 'warning' | 'error' | 'default' }
> = {
  trialing: { label: 'Prueba', color: 'info' },
  active: { label: 'Activo', color: 'success' },
  past_due: { label: 'Pago Pendiente', color: 'warning' },
  canceled: { label: 'Cancelado', color: 'default' },
  expired: { label: 'Expirado', color: 'error' },
};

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
  const { activeOrganizationId, canManageBilling } = useTenant();
  const [upgradeOpen, setUpgradeOpen] = useState(false);
  const [upgradeTargetPlan, setUpgradeTargetPlan] = useState<'base' | 'pro'>('base');

  const checkoutReturn = searchParams.get('checkout');

  const subQuery = useQuery({
    queryKey: ['billing-subscription', activeOrganizationId],
    queryFn: () => api.getSubscription(),
  });

  useEffect(() => {
    if (checkoutReturn === 'success') {
      void queryClient.invalidateQueries({ queryKey: ['billing-subscription'] });
    }
  }, [checkoutReturn, queryClient]);

  const openUpgrade = (target: 'base' | 'pro') => {
    setUpgradeTargetPlan(target);
    setUpgradeOpen(true);
  };

  const sub = subQuery.data;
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
      <Box>
        <Typography variant="h4" fontWeight={600}>
          Plan y Suscripción
        </Typography>
        <Typography variant="body2" color="text.secondary">
          Administra el plan de tu OTEC, límites de ejecuciones SENCE y pagos mensuales en UF vía
          Flow.cl o Mercado Pago.
        </Typography>
      </Box>

      {checkoutReturn === 'success' && (
        <Alert severity="success">
          ¡Recibimos tu retorno desde la pasarela de pago! Tu suscripción se activará
          automáticamente en cuanto se confirme la notificación del pago.
        </Alert>
      )}

      {subQuery.isLoading ? (
        <Paper variant="outlined" sx={{ p: 4 }}>
          <Stack direction="row" spacing={2} alignItems="center">
            <CircularProgress size={24} />
            <Typography variant="body2">Cargando estado de suscripción…</Typography>
          </Stack>
        </Paper>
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
          <Paper variant="outlined" sx={{ p: 3 }}>
            <Stack spacing={2.5}>
              <Stack
                direction={{ xs: 'column', md: 'row' }}
                justifyContent="space-between"
                alignItems={{ xs: 'flex-start', md: 'center' }}
                spacing={2}
              >
                <Stack spacing={0.5}>
                  <Stack direction="row" spacing={1.5} alignItems="center" flexWrap="wrap">
                    <WorkspacePremiumIcon color="primary" />
                    <Typography variant="h5" fontWeight={700}>
                      {sub.plan_name}
                    </Typography>
                    <Chip
                      size="small"
                      label={PLAN_STATUS_META[sub.plan_status].label}
                      color={PLAN_STATUS_META[sub.plan_status].color}
                    />
                    {sub.billing_provider && (
                      <Chip
                        size="small"
                        variant="outlined"
                        label={PROVIDER_LABELS[sub.billing_provider]}
                      />
                    )}
                  </Stack>
                  <Typography variant="body2" color="text.secondary">
                    {sub.plan === 'trial'
                      ? `Período de prueba: ${sub.trial_days_remaining} días restantes (vence el ${formatDate(sub.trial_ends_at)}).`
                      : sub.current_period_end
                        ? `Ciclo vigente hasta el ${formatDate(sub.current_period_end)}.`
                        : 'Suscripción mensual indexada en UF.'}
                  </Typography>
                </Stack>

                <Stack alignItems={{ xs: 'flex-start', md: 'flex-end' }} spacing={0.5}>
                  <Typography variant="h5" fontWeight={700}>
                    {sub.price_uf === 0 ? 'Gratis (14 días)' : formatUf(sub.price_uf)}
                  </Typography>
                  <Typography variant="caption" color="text.secondary">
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
                    <Typography variant="subtitle2" fontWeight={600}>
                      Ejecuciones de cursos ({sub.plan === 'trial' ? 'en prueba' : 'año actual'})
                    </Typography>
                    <Typography variant="body2" fontWeight={600}>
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
                      sx={{ height: 8, borderRadius: 1 }}
                    />
                  ) : (
                    <LinearProgress
                      variant="determinate"
                      value={100}
                      color="success"
                      sx={{ height: 8, borderRadius: 1, opacity: 0.35 }}
                    />
                  )}
                </Box>

                <Box>
                  <Stack direction="row" justifyContent="space-between" sx={{ mb: 0.75 }}>
                    <Typography variant="subtitle2" fontWeight={600}>
                      Usuarios internos del OTEC
                    </Typography>
                    <Typography variant="body2" fontWeight={600}>
                      {sub.usage.users_used} / {sub.usage.users_limit} usuarios
                    </Typography>
                  </Stack>
                  <LinearProgress
                    variant="determinate"
                    value={userUsagePct}
                    color={userUsagePct >= 100 ? 'warning' : 'primary'}
                    sx={{ height: 8, borderRadius: 1 }}
                  />
                </Box>
              </Box>
            </Stack>
          </Paper>

          {/* Plan Comparison Cards */}
          <Box>
            <Typography variant="h6" fontWeight={600} gutterBottom>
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
                      borderColor: isCurrent ? 'primary.main' : 'divider',
                      borderWidth: isCurrent ? 2 : 1,
                    }}
                  >
                    <Box>
                      <Stack
                        direction="row"
                        justifyContent="space-between"
                        alignItems="center"
                        sx={{ mb: 1 }}
                      >
                        <Typography variant="h6" fontWeight={700}>
                          {planItem.name}
                        </Typography>
                        {isCurrent && <Chip size="small" label="Plan actual" color="primary" />}
                      </Stack>

                      <Typography variant="h5" fontWeight={700} color="primary">
                        {planItem.price_uf === 0 ? '0 UF' : formatUf(planItem.price_uf)}
                      </Typography>
                      <Typography variant="caption" color="text.secondary" display="block" sx={{ mb: 2 }}>
                        {planItem.price_uf === 0
                          ? 'Prueba 14 días / hasta 2 cursos'
                          : `≈ ${formatClp(planItem.estimated_clp)} / mes`}
                      </Typography>

                      <List dense disablePadding>
                        {planItem.highlights.map((hl) => (
                          <ListItem key={hl} disableGutters sx={{ py: 0.4 }}>
                            <ListItemIcon sx={{ minWidth: 28 }}>
                              <CheckIcon fontSize="small" color="success" />
                            </ListItemIcon>
                            <ListItemText primary={hl} primaryTypographyProps={{ variant: 'body2' }} />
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
                              variant={
                                isCurrent && !sub.is_blocked
                                  ? 'outlined'
                                  : planItem.plan === 'pro'
                                    ? 'contained'
                                    : 'contained'
                              }
                              fullWidth
                              disabled={!canManageBilling || (isCurrent && sub.plan_status === 'active')}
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
          <Paper variant="outlined" sx={{ p: 3 }}>
            <Typography variant="h6" fontWeight={600} gutterBottom>
              Historial de Eventos de Facturación
            </Typography>
            {sub.recent_events.length === 0 ? (
              <Alert severity="info">
                Aún no se registran cobros ni notificaciones de Flow.cl o Mercado Pago para este
                OTEC.
              </Alert>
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
                        <TableRow key={ev.id}>
                          <TableCell>{new Date(ev.received_at).toLocaleString('es-CL')}</TableCell>
                          <TableCell>{PROVIDER_LABELS[ev.provider]}</TableCell>
                          <TableCell sx={{ fontFamily: 'monospace', fontSize: 12 }}>
                            {ev.event_type}
                          </TableCell>
                          <TableCell>{ev.plan ? planLabel[ev.plan] : '—'}</TableCell>
                          <TableCell>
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
