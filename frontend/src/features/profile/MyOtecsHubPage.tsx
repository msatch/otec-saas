import { Invitations } from '@/app/Invitations';
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Alert,
  Box,
  Button,
  Card,
  CardActions,
  CardContent,
  Chip,
  Divider,
  Grid,
  Paper,
  Stack,
  Typography,
} from '@mui/material';
import AddBusinessOutlinedIcon from '@mui/icons-material/AddBusinessOutlined';
import ArrowForwardIcon from '@mui/icons-material/ArrowForward';
import ContentCopyIcon from '@mui/icons-material/ContentCopy';
import DomainOutlinedIcon from '@mui/icons-material/DomainOutlined';
import VerifiedUserOutlinedIcon from '@mui/icons-material/VerifiedUserOutlined';
import { useAuth } from '@/app/AuthContext';
import { useTenant } from '@/app/TenantContext';
import type { OrganizationSummary, PlanStatus, PlanTier } from '@/domain/nch2728';
import { PLAN_STATUS_DISPLAY, PLAN_TIER_DISPLAY, ROLE_DISPLAY } from '@/domain/statusLabels';
import { PageHeader } from '@/components/ui/PageHeader';
import { monoSx, tokens } from '@/theme/tokens';

function OrgCard({
  org,
  isActive,
  onEnter,
}: {
  org: OrganizationSummary;
  isActive: boolean;
  onEnter: (org: OrganizationSummary) => void;
}) {
  const roleMeta = org.role
    ? (ROLE_DISPLAY[org.role] ?? { label: org.role, color: 'default' as const })
    : { label: 'Miembro', color: 'default' as const };
  const statusMeta = org.plan_status
    ? (PLAN_STATUS_DISPLAY[org.plan_status as PlanStatus] ?? {
        label: org.plan_status,
        color: 'default' as const,
      })
    : { label: 'Activo', color: 'default' as const };
  const planLabel = org.plan ? (PLAN_TIER_DISPLAY[org.plan as PlanTier] ?? org.plan) : 'Plan';
  const needsPayment = org.plan_status === 'pending_payment' || org.plan_status === 'expired';

  return (
    <Card
      variant="outlined"
      sx={{
        height: '100%',
        display: 'flex',
        flexDirection: 'column',
        borderColor: isActive ? tokens.colors.brand.main : tokens.colors.border,
        boxShadow: isActive ? tokens.shadows.card : 'none',
      }}
    >
      <CardContent sx={{ flexGrow: 1 }}>
        <Stack spacing={1.5}>
          <Stack direction="row" justifyContent="space-between" alignItems="flex-start" spacing={1}>
            <Box sx={{ minWidth: 0 }}>
              <Typography variant="subtitle1" fontWeight={700} noWrap>
                {org.brand_name || org.legal_name}
              </Typography>
              {org.brand_name && (
                <Typography variant="caption" color="text.secondary" noWrap display="block">
                  {org.legal_name}
                </Typography>
              )}
            </Box>
            {isActive && <Chip size="small" label="Activa" color="primary" variant="outlined" />}
          </Stack>

          <Typography variant="body2" color="text.secondary" sx={monoSx}>
            RUT {org.rut}
            {org.sence_code ? ` · SENCE ${org.sence_code}` : ''}
          </Typography>

          <Stack direction="row" spacing={0.75} flexWrap="wrap" useFlexGap>
            <Chip size="small" label={roleMeta.label} color={roleMeta.color} variant="outlined" />
            <Chip size="small" label={planLabel} variant="outlined" />
            <Chip size="small" label={statusMeta.label} color={statusMeta.color} />
          </Stack>
        </Stack>
      </CardContent>
      <Divider />
      <CardActions sx={{ px: 2, py: 1.25, justifyContent: 'space-between' }}>
        <Typography variant="caption" color="text.secondary">
          Facturación independiente por RUT
        </Typography>
        <Button
          size="small"
          variant={needsPayment ? 'contained' : 'outlined'}
          color={needsPayment ? 'warning' : 'primary'}
          endIcon={<ArrowForwardIcon fontSize="small" />}
          onClick={() => onEnter(org)}
        >
          {needsPayment ? 'Activar plan' : 'Entrar'}
        </Button>
      </CardActions>
    </Card>
  );
}

export function MyOtecsHubPage() {
  const navigate = useNavigate();
  const { user } = useAuth();
  const { organizations, activeOrganizationId, switchOrganization } = useTenant();
  const [copied, setCopied] = useState(false);

  const ownedOrTeamOrgs = organizations.filter((o) => o.role !== 'consultant');
  const consultantOrgs = organizations.filter((o) => o.role === 'consultant');

  const handleEnterOrg = (org: OrganizationSummary) => {
    switchOrganization(org.id);
    if (org.plan_status === 'pending_payment' || org.plan_status === 'expired') {
      navigate('/suscripcion');
    } else {
      navigate('/');
    }
  };

  const handleCopyEmail = async () => {
    if (!user?.email) return;
    try {
      await navigator.clipboard.writeText(user.email);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2500);
    } catch {
      // Clipboard may be unavailable in non-HTTPS contexts.
    }
  };

  return (
    <Stack spacing={3}>
      <Invitations />
      <PageHeader
        title="Mis OTECs"
        subtitle="Tu perfil personal centraliza todos los OTECs que administras o asesoras. Cada OTEC opera en un entorno aislado con su propio RUT, SGC NCh 2728 y suscripción."
        actions={
          <Stack direction="row" spacing={1.25}>
            {consultantOrgs.length > 0 && (
              <Button
                variant="outlined"
                startIcon={<DomainOutlinedIcon fontSize="small" />}
                onClick={() => navigate('/consultor')}
              >
                Semáforo Consultor
              </Button>
            )}
            <Button
              variant="contained"
              startIcon={<AddBusinessOutlinedIcon fontSize="small" />}
              onClick={() => navigate('/crear-otec')}
            >
              Registrar nuevo OTEC
            </Button>
          </Stack>
        }
      />

      {organizations.length === 0 ? (
        <Paper variant="outlined" sx={{ p: 4 }}>
          <Stack spacing={2.5} maxWidth={620}>
            <Stack direction="row" spacing={1} alignItems="center">
              <VerifiedUserOutlinedIcon color="primary" />
              <Typography variant="h6" fontWeight={700}>
                Panel listo para vincular OTECs
              </Typography>
            </Stack>
            <Typography variant="body2" color="text.secondary">
              Aún no tienes OTECs vinculados a <strong>{user?.email}</strong>. Si eres consultor NCh
              2728, comparte tu correo con el dueño del OTEC para que te invite sin costo desde
              <strong> Equipo</strong> (tu cupo de consultor es gratuito e ilimitado).
            </Typography>
            <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5}>
              <Button
                variant="outlined"
                startIcon={<ContentCopyIcon fontSize="small" />}
                onClick={() => void handleCopyEmail()}
              >
                {copied ? 'Correo copiado' : `Copiar mi correo (${user?.email ?? ''})`}
              </Button>
              <Button
                variant="contained"
                startIcon={<AddBusinessOutlinedIcon fontSize="small" />}
                onClick={() => navigate('/crear-otec')}
              >
                Crear mi propio OTEC
              </Button>
            </Stack>
          </Stack>
        </Paper>
      ) : (
        <>
          {ownedOrTeamOrgs.length > 0 && (
            <Stack spacing={1.5}>
              <Typography variant="subtitle1" fontWeight={700}>
                OTECs que administro o integro ({ownedOrTeamOrgs.length})
              </Typography>
              <Grid container spacing={2}>
                {ownedOrTeamOrgs.map((org) => (
                  <Grid item xs={12} sm={6} lg={4} key={org.id}>
                    <OrgCard
                      org={org}
                      isActive={org.id === activeOrganizationId}
                      onEnter={handleEnterOrg}
                    />
                  </Grid>
                ))}
              </Grid>
            </Stack>
          )}

          {consultantOrgs.length > 0 && (
            <Stack spacing={1.5}>
              <Stack
                direction={{ xs: 'column', sm: 'row' }}
                justifyContent="space-between"
                alignItems={{ xs: 'flex-start', sm: 'center' }}
                spacing={1}
              >
                <Typography variant="subtitle1" fontWeight={700}>
                  OTECs que asesoro como Consultor NCh 2728 ({consultantOrgs.length})
                </Typography>
                <Button size="small" onClick={() => navigate('/consultor')}>
                  Ver vista consolidada de brechas
                </Button>
              </Stack>
              <Grid container spacing={2}>
                {consultantOrgs.map((org) => (
                  <Grid item xs={12} sm={6} lg={4} key={org.id}>
                    <OrgCard
                      org={org}
                      isActive={org.id === activeOrganizationId}
                      onEnter={handleEnterOrg}
                    />
                  </Grid>
                ))}
              </Grid>
            </Stack>
          )}

          <Alert severity="info" variant="outlined">
            Cada OTEC corresponde a una razón social y RUT único (Ley 19.518, giro único) con su
            propio certificado NCh 2728:2015, archivo de evidencias de 3 años y suscripción mensual.
          </Alert>
        </>
      )}
    </Stack>
  );
}
