import { Invitations } from '@/app/Invitations';
import { useState, type FormEvent } from 'react';
import { Navigate, useNavigate } from 'react-router-dom';
import { useMutation } from '@tanstack/react-query';
import { Alert, Box, Button, Chip, Paper, Stack, TextField, Typography } from '@mui/material';
import BusinessOutlinedIcon from '@mui/icons-material/BusinessOutlined';
import LogoutIcon from '@mui/icons-material/Logout';
import { ApiError } from '@/api/client';
import { api } from '@/api/endpoints';
import { useAuth } from '@/app/AuthContext';
import { formatRut, isValidRut } from '@/domain/rut';
import { monoSx } from '@/theme/tokens';

function getErrorMessage(err: unknown): string {
  if (err instanceof ApiError) return err.message;
  if (err instanceof Error) return err.message;
  return 'No se pudo registrar el OTEC. Intenta nuevamente.';
}

export function BootstrapOrganizationPage() {
  const navigate = useNavigate();
  const { user, session, isAuthenticated, isLoading, applySession, logout } = useAuth();

  const [legalName, setLegalName] = useState('');
  const [brandName, setBrandName] = useState('');
  const [rut, setRut] = useState('');
  const [senceCode, setSenceCode] = useState('');
  const [formError, setFormError] = useState<string | null>(null);

  const bootstrapMutation = useMutation({
    mutationFn: () =>
      api.authBootstrapOrganization({
        legal_name: legalName.trim(),
        brand_name: brandName.trim() || null,
        rut: formatRut(rut),
        sence_code: senceCode.trim() || null,
      }),
    onSuccess: (nextSession) => {
      applySession(nextSession);
      const createdOrg = nextSession.organizations.find(
        (o) => o.id === nextSession.active_organization_id,
      );
      if (createdOrg?.plan_status === 'pending_payment') {
        navigate('/suscripcion', { replace: true });
      } else {
        navigate('/onboarding', { replace: true });
      }
    },
  });

  const consultantIntentMutation = useMutation({
    mutationFn: () => api.updateProfile({ onboarding_intent: 'consultant' }),
    onSuccess: (nextSession) => {
      applySession(nextSession);
      navigate('/mis-otecs', { replace: true });
    },
  });

  if (!isLoading && !isAuthenticated) {
    return <Navigate to="/ingresar?next=%2Fcrear-otec" replace />;
  }

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    setFormError(null);

    if (legalName.trim().length < 3) {
      setFormError('Ingresa la Razón Social del OTEC (mínimo 3 caracteres).');
      return;
    }
    if (!isValidRut(rut)) {
      setFormError('Ingresa un RUT chileno válido (ej: 76.123.456-0).');
      return;
    }

    bootstrapMutation.mutate();
  };

  const handleSignOut = async () => {
    await logout();
    navigate('/ingresar', { replace: true });
  };

  const hasExistingOrgs = (session?.organizations.length ?? 0) > 0;

  return (
    <Box maxWidth={560} mx="auto" mt={{ xs: 2, sm: 4 }}>
      <Paper variant="outlined" sx={{ p: { xs: 3, sm: 4 } }}>
        <Stack spacing={3} component="form" onSubmit={handleSubmit} noValidate>
          <Invitations />
          <Stack direction="row" justifyContent="space-between" alignItems="center" spacing={1}>
            <Chip
              icon={<BusinessOutlinedIcon />}
              label={
                hasExistingOrgs
                  ? 'Nuevo OTEC adicional · Facturación por RUT'
                  : 'Prueba Gratis 14 días · Sin tarjeta'
              }
              color={hasExistingOrgs ? 'default' : 'primary'}
              variant="outlined"
              size="small"
            />
            <Button
              size="small"
              color="inherit"
              startIcon={<LogoutIcon fontSize="small" />}
              onClick={() => void handleSignOut()}
            >
              Cerrar sesión
            </Button>
          </Stack>

          <Box>
            <Typography variant="h5" fontWeight={700}>
              {hasExistingOrgs ? 'Registrar otro OTEC' : 'Registra tu OTEC'}
            </Typography>
            <Typography variant="body2" color="text.secondary" mt={0.5}>
              Conectado como <strong>{user?.full_name || user?.email}</strong> (
              <code>{user?.email}</code>).{' '}
              {hasExistingOrgs
                ? 'Cada OTEC adicional cuenta con su propio entorno aislado NCh 2728:2015 y requiere activar su propia suscripción mensual por RUT.'
                : 'Completa los datos legales de tu organismo técnico para activar tu entorno aislado bajo NCh 2728:2015.'}
            </Typography>
          </Box>

          {!hasExistingOrgs && (
            <Alert
              severity="info"
              variant="outlined"
              action={
                <Button
                  size="small"
                  color="inherit"
                  disabled={consultantIntentMutation.isPending}
                  onClick={() => consultantIntentMutation.mutate()}
                >
                  Soy Consultor
                </Button>
              }
            >
              ¿Eres <strong>Consultor o Auditor Interno NCh 2728</strong> y solo asesoras OTECs de
              clientes? Ingresa gratis sin crear un OTEC.
            </Alert>
          )}

          {formError && <Alert severity="error">{formError}</Alert>}
          {bootstrapMutation.isError && (
            <Alert severity="error">{getErrorMessage(bootstrapMutation.error)}</Alert>
          )}

          <TextField
            label="Razón Social del OTEC"
            value={legalName}
            onChange={(e) => setLegalName(e.target.value)}
            placeholder="Ej: Capacitación y Desarrollo Sur SpA"
            required
            fullWidth
          />

          <TextField
            label="RUT del OTEC"
            value={rut}
            onChange={(e) => setRut(formatRut(e.target.value))}
            placeholder="76.123.456-0"
            helperText="Validado con dígito verificador chileno (módulo 11)."
            InputProps={{ sx: monoSx }}
            required
            fullWidth
          />

          <TextField
            label="Nombre de Fantasía / Marca (opcional)"
            value={brandName}
            onChange={(e) => setBrandName(e.target.value)}
            placeholder="Ej: CapacitaSur OTEC"
            fullWidth
          />

          <TextField
            label="Código o Registro SENCE (opcional)"
            value={senceCode}
            onChange={(e) => setSenceCode(e.target.value)}
            placeholder="Ej: OTEC-10452"
            InputProps={{ sx: monoSx }}
            fullWidth
          />

          <Stack direction="row" justifyContent="space-between" spacing={2} pt={1}>
            {hasExistingOrgs ? (
              <Button variant="text" onClick={() => navigate('/mis-otecs')}>
                Volver a Mis OTECs
              </Button>
            ) : (
              <Box />
            )}
            <Button
              type="submit"
              variant="contained"
              size="large"
              disabled={bootstrapMutation.isPending}
            >
              {bootstrapMutation.isPending
                ? 'Creando espacio OTEC…'
                : 'Crear OTEC y continuar al SGC'}
            </Button>
          </Stack>
        </Stack>
      </Paper>
    </Box>
  );
}
