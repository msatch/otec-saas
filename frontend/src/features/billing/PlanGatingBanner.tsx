import { useState } from 'react';
import { Link as RouterLink } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Alert, Button, Stack } from '@mui/material';
import { api } from '@/api/endpoints';
import { useTenant } from '@/app/TenantContext';
import { UpgradePlanDialog } from './UpgradePlanDialog';

export function PlanGatingBanner() {
  const { activeOrganizationId, canManageBilling } = useTenant();
  const [dismissed, setDismissed] = useState(false);
  const [upgradeOpen, setUpgradeOpen] = useState(false);

  const subQuery = useQuery({
    queryKey: ['billing-subscription', activeOrganizationId],
    queryFn: async () => {
      if (typeof api.getSubscription !== 'function') return null;
      return api.getSubscription();
    },
    enabled: canManageBilling,
    staleTime: 60_000,
    retry: false,
  });

  const sub = subQuery.data;
  if (!sub) return null;

  const isExpiredOrBlocked =
    sub.is_blocked || sub.plan_status === 'expired' || sub.plan_status === 'canceled';
  const isPastDue = sub.plan_status === 'past_due';
  const isTrial = sub.plan === 'trial';

  if (!isExpiredOrBlocked && !isPastDue && !isTrial) {
    return null;
  }

  if (dismissed && !isExpiredOrBlocked && !isPastDue) {
    return null;
  }

  const courseLimit = sub.usage.course_runs_limit ?? 2;
  const remainingCourses = Math.max(0, courseLimit - sub.usage.course_runs_used);
  const trialLow = sub.trial_days_remaining <= 3 || remainingCourses === 0;

  let severity: 'error' | 'warning' | 'info' = 'info';
  let message = '';

  if (isExpiredOrBlocked) {
    severity = 'error';
    message =
      (isTrial ? 'Tu prueba gratuita finalizó. ' : 'Tu OTEC requiere una suscripción vigente. ') +
      'Activa Plan OTEC Base (1,5 UF/mes) o Plan OTEC Pro (3,0 UF/mes) para crear nuevos cursos y emitir diplomas.';
  } else if (isPastDue) {
    severity = 'warning';
    message =
      'Tu suscripción tiene un pago pendiente. Regulariza tu plan para mantener activas las operaciones del OTEC.';
  } else {
    severity = trialLow ? 'warning' : 'info';
    message = `Prueba Gratis: te quedan ${sub.trial_days_remaining} días y ${remainingCourses}/${courseLimit} cursos disponibles.`;
  }

  return (
    <>
      <Alert
        severity={severity}
        className="no-print"
        onClose={!isExpiredOrBlocked && !isPastDue ? () => setDismissed(true) : undefined}
        sx={{
          mb: 3,
          '& .MuiAlert-action': {
            pt: { xs: 1, sm: 0 },
            alignItems: 'center',
          },
          flexWrap: { xs: 'wrap', sm: 'nowrap' },
        }}
        action={
          <Stack direction="row" spacing={1} alignItems="center" sx={{ flexShrink: 0 }}>
            <Button
              component={RouterLink}
              to="/suscripcion"
              color="inherit"
              size="small"
              variant="text"
            >
              Ver planes
            </Button>
            {canManageBilling && (
              <Button
                color="inherit"
                size="small"
                variant="outlined"
                sx={{ borderColor: 'currentColor' }}
                onClick={() => setUpgradeOpen(true)}
              >
                {isExpiredOrBlocked ? 'Activar Plan' : 'Mejorar Plan'}
              </Button>
            )}
          </Stack>
        }
      >
        {message}
      </Alert>

      <UpgradePlanDialog
        open={upgradeOpen}
        onClose={() => setUpgradeOpen(false)}
        initialPlan={sub.plan === 'base' ? 'pro' : 'base'}
        availablePlans={sub.available_plans}
        ufClpRate={sub.uf_clp_rate}
        currentPlan={sub.plan}
        canManageBilling={canManageBilling}
        reasonMessage={isExpiredOrBlocked ? message : null}
      />
    </>
  );
}
