import { useEffect, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import {
  Alert,
  Box,
  Button,
  Chip,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Divider,
  FormControlLabel,
  Radio,
  RadioGroup,
  Stack,
  Typography,
} from '@mui/material';
import OpenInNewIcon from '@mui/icons-material/OpenInNew';
import CheckCircleOutlineIcon from '@mui/icons-material/CheckCircleOutline';
import { api } from '@/api/endpoints';
import { ApiError } from '@/api/client';
import type {
  AvailablePlan,
  BillingProvider,
  CreateCheckoutResult,
  PlanTier,
} from '@/domain/nch2728';
import { monoSx, tabularSx, tokens } from '@/theme/tokens';

export const DEFAULT_PAID_PLANS: Array<{
  plan: 'base' | 'pro';
  name: string;
  price_uf: number;
  summary: string;
}> = [
  {
    plan: 'base',
    name: 'Plan OTEC Base',
    price_uf: 1.5,
    summary:
      'Hasta 60 ejecuciones de cursos/año, relatores ilimitados, Sala de Auditoría y 2 usuarios.',
  },
  {
    plan: 'pro',
    name: 'Plan OTEC Pro',
    price_uf: 3.0,
    summary:
      'Ejecuciones ilimitadas, hasta 8 usuarios internos, archivo ZIP anual 1-clic y plantillas personalizadas.',
  },
];

export function formatClp(amount: number): string {
  return `$${Math.round(amount).toLocaleString('es-CL')} CLP`;
}

export function formatUf(uf: number): string {
  return `${uf.toLocaleString('es-CL', { minimumFractionDigits: 1, maximumFractionDigits: 1 })} UF/mes`;
}

export interface UpgradePlanDialogProps {
  open: boolean;
  onClose: () => void;
  initialPlan?: 'base' | 'pro';
  availablePlans?: AvailablePlan[];
  ufClpRate?: number;
  currentPlan?: PlanTier;
  canManageBilling?: boolean;
  reasonMessage?: string | null;
}

export function UpgradePlanDialog({
  open,
  onClose,
  initialPlan = 'base',
  availablePlans,
  ufClpRate = 38500,
  currentPlan,
  canManageBilling = true,
  reasonMessage,
}: UpgradePlanDialogProps) {
  const queryClient = useQueryClient();
  const [selectedPlan, setSelectedPlan] = useState<'base' | 'pro'>(initialPlan);
  const [provider, setProvider] = useState<BillingProvider>('flow');
  const [checkoutResult, setCheckoutResult] = useState<CreateCheckoutResult | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setSelectedPlan(initialPlan);
      setCheckoutResult(null);
      setErrorMessage(null);
    }
  }, [open, initialPlan]);

  const paidPlans = DEFAULT_PAID_PLANS.map((fallback) => {
    const match = availablePlans?.find((p) => p.plan === fallback.plan);
    return {
      plan: fallback.plan,
      name: match?.name ?? fallback.name,
      price_uf: match?.price_uf ?? fallback.price_uf,
      estimated_clp: match?.estimated_clp ?? Math.round(fallback.price_uf * ufClpRate),
      summary: match?.highlights?.join(' · ') ?? fallback.summary,
    };
  });

  const checkoutMutation = useMutation({
    mutationFn: () => {
      const returnUrl =
        typeof window !== 'undefined'
          ? `${window.location.origin}/suscripcion?checkout=success`
          : '/suscripcion?checkout=success';
      return api.createBillingCheckout({
        plan: selectedPlan,
        provider,
        return_url: returnUrl,
      });
    },
    onSuccess: (res) => {
      setErrorMessage(null);
      setCheckoutResult(res);
      void queryClient.invalidateQueries({ queryKey: ['billing-subscription'] });
    },
    onError: (err) => {
      if (err instanceof ApiError) {
        if (err.status === 403) {
          setErrorMessage(
            'Solo el Director (owner) o Administrador del OTEC puede activar o cambiar la suscripción.',
          );
          return;
        }
        setErrorMessage(err.message);
        return;
      }
      setErrorMessage('No se pudo iniciar el proceso de pago. Intenta nuevamente.');
    },
  });

  const providerLabel = provider === 'flow' ? 'Flow.cl' : 'Mercado Pago';

  return (
    <Dialog open={open} onClose={onClose} maxWidth="sm" fullWidth>
      <DialogTitle>Activar o Mejorar Plan OTEC Al Día</DialogTitle>
      <DialogContent dividers>
        <Stack spacing={2.5} sx={{ mt: 0.5 }}>
          {reasonMessage && <Alert severity="warning">{reasonMessage}</Alert>}

          {!canManageBilling && (
            <Alert severity="info">
              Solo el Director (owner) o Administrador del OTEC puede iniciar pagos de suscripción.
            </Alert>
          )}

          {checkoutResult ? (
            <Stack spacing={2}>
              <Alert severity="success" icon={<CheckCircleOutlineIcon />}>
                Sesión de pago generada correctamente. Completa el pago en{' '}
                <strong>{checkoutResult.provider === 'flow' ? 'Flow.cl' : 'Mercado Pago'}</strong>{' '}
                para activar tu plan inmediatamente.
              </Alert>
              <Box
                sx={{
                  p: 2,
                  bgcolor: tokens.colors.canvas,
                  border: `1px solid ${tokens.colors.border}`,
                  borderRadius: `${tokens.radii.sm}px`,
                }}
              >
                <Stack spacing={1}>
                  <Stack direction="row" justifyContent="space-between">
                    <Typography variant="body2" color="text.secondary">
                      Plan seleccionado
                    </Typography>
                    <Typography variant="body2" fontWeight={600}>
                      {checkoutResult.plan === 'pro' ? 'Plan OTEC Pro' : 'Plan OTEC Base'}
                    </Typography>
                  </Stack>
                  <Stack direction="row" justifyContent="space-between">
                    <Typography variant="body2" color="text.secondary">
                      Monto mensual
                    </Typography>
                    <Typography variant="body2" fontWeight={600} sx={tabularSx}>
                      {formatUf(checkoutResult.amount_uf)} ({formatClp(checkoutResult.amount_clp)})
                    </Typography>
                  </Stack>
                  <Stack direction="row" justifyContent="space-between">
                    <Typography variant="body2" color="text.secondary">
                      Código de sesión
                    </Typography>
                    <Typography variant="caption" sx={monoSx}>
                      {checkoutResult.checkout_id}
                    </Typography>
                  </Stack>
                </Stack>
              </Box>
              <Button
                variant="contained"
                size="large"
                component="a"
                href={checkoutResult.checkout_url}
                target="_blank"
                rel="noopener noreferrer"
                endIcon={<OpenInNewIcon />}
                fullWidth
              >
                Ir a pagar en {checkoutResult.provider === 'flow' ? 'Flow.cl' : 'Mercado Pago'}
              </Button>
            </Stack>
          ) : (
            <>
              <Box>
                <Typography variant="subtitle2" sx={{ mb: 1.25 }}>
                  1. Selecciona tu plan (valores en UF)
                </Typography>
                <RadioGroup
                  value={selectedPlan}
                  onChange={(e) => setSelectedPlan(e.target.value as 'base' | 'pro')}
                >
                  <Stack spacing={1.25}>
                    {paidPlans.map((item) => {
                      const isSelected = selectedPlan === item.plan;
                      const isCurrent = currentPlan === item.plan;
                      return (
                        <Box
                          key={item.plan}
                          onClick={() => setSelectedPlan(item.plan)}
                          sx={{
                            p: 1.75,
                            cursor: 'pointer',
                            borderRadius: `${tokens.radii.sm}px`,
                            border: `1px solid ${
                              isSelected ? tokens.colors.brand.main : tokens.colors.border
                            }`,
                            bgcolor: isSelected ? tokens.colors.brand.light : tokens.colors.surface,
                            transition: `background-color ${tokens.motion.fast}, border-color ${tokens.motion.fast}`,
                          }}
                        >
                          <FormControlLabel
                            value={item.plan}
                            control={<Radio size="small" />}
                            sx={{ alignItems: 'flex-start', m: 0, width: '100%' }}
                            label={
                              <Box sx={{ ml: 0.5, width: '100%' }}>
                                <Stack
                                  direction="row"
                                  justifyContent="space-between"
                                  alignItems="center"
                                  spacing={1}
                                >
                                  <Stack direction="row" spacing={1} alignItems="center">
                                    <Typography variant="subtitle2">{item.name}</Typography>
                                    {isCurrent && (
                                      <Chip size="small" label="Actual" color="info" />
                                    )}
                                  </Stack>
                                  <Typography
                                    variant="subtitle2"
                                    fontWeight={700}
                                    color="primary"
                                    sx={tabularSx}
                                  >
                                    {formatUf(item.price_uf)}
                                  </Typography>
                                </Stack>
                                <Typography
                                  variant="caption"
                                  color="text.secondary"
                                  display="block"
                                  sx={tabularSx}
                                >
                                  Referencia: {formatClp(item.estimated_clp)} / mes (UF ={' '}
                                  {formatClp(ufClpRate)})
                                </Typography>
                                <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>
                                  {item.summary}
                                </Typography>
                              </Box>
                            }
                          />
                        </Box>
                      );
                    })}
                  </Stack>
                </RadioGroup>
              </Box>

              <Divider />

              <Box>
                <Typography variant="subtitle2" sx={{ mb: 1 }}>
                  2. Pasarela de pago en Chile
                </Typography>
                <RadioGroup
                  row
                  value={provider}
                  onChange={(e) => setProvider(e.target.value as BillingProvider)}
                >
                  <FormControlLabel
                    value="flow"
                    control={<Radio size="small" />}
                    label="Flow.cl (Webpay, Mach, Khipu)"
                  />
                  <FormControlLabel
                    value="mercado_pago"
                    control={<Radio size="small" />}
                    label="Mercado Pago Suscripciones"
                  />
                </RadioGroup>
              </Box>

              {errorMessage && <Alert severity="error">{errorMessage}</Alert>}
            </>
          )}
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>Cerrar</Button>
        {!checkoutResult && (
          <Button
            variant="contained"
            disabled={!canManageBilling || checkoutMutation.isPending}
            onClick={() => checkoutMutation.mutate()}
          >
            {checkoutMutation.isPending
              ? 'Generando sesión…'
              : `Continuar con ${providerLabel}`}
          </Button>
        )}
      </DialogActions>
    </Dialog>
  );
}
