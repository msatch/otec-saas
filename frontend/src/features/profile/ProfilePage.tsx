import { useEffect, useState, type FormEvent } from 'react';
import { useMutation } from '@tanstack/react-query';
import {
  Alert,
  Avatar,
  Box,
  Button,
  Chip,
  Divider,
  FormControlLabel,
  MenuItem,
  Paper,
  Stack,
  Switch,
  TextField,
  Typography,
} from '@mui/material';
import SaveOutlinedIcon from '@mui/icons-material/SaveOutlined';
import { ApiError, apiData } from '@/api/client';
import { api } from '@/api/endpoints';
import { useAuth } from '@/app/AuthContext';
import { useTenant } from '@/app/TenantContext';
import type { OnboardingIntent } from '@/domain/nch2728';
import { ROLE_DISPLAY } from '@/domain/statusLabels';
import { PageHeader } from '@/components/ui/PageHeader';
import { monoSx, tokens } from '@/theme/tokens';

function getErrorMessage(err: unknown): string {
  if (err instanceof ApiError) return err.message;
  if (err instanceof Error) return err.message;
  return 'No se pudo guardar tu perfil. Intenta nuevamente.';
}

export function ProfilePage() {
  const { user, applySession, logout } = useAuth();
  const sessions = useMutation({
    mutationFn: async ({ action, id }: { action: string; id?: string }) => {
      const list = await apiData<Array<{ id: string; seen: string; current: boolean }>>(
        '/auth/sessions',
        { method: 'POST', body: { action, id } },
      );
      if (action === 'all') await logout();
      return list;
    },
  });
  const { organizations } = useTenant();

  const [fullName, setFullName] = useState(user?.full_name ?? '');
  const [phone, setPhone] = useState(user?.phone ?? '');
  const [intent, setIntent] = useState<OnboardingIntent>(user?.onboarding_intent ?? 'otec_owner');
  const [emailReminders, setEmailReminders] = useState<boolean>(
    user?.notification_prefs?.email_reminders ?? true,
  );
  const [savedNotice, setSavedNotice] = useState(false);

  useEffect(() => {
    setFullName(user?.full_name ?? '');
    setPhone(user?.phone ?? '');
    setIntent(user?.onboarding_intent ?? 'otec_owner');
    setEmailReminders(user?.notification_prefs?.email_reminders ?? true);
  }, [user]);

  const saveMutation = useMutation({
    mutationFn: () =>
      api.updateProfile({
        full_name: fullName.trim() || null,
        phone: phone.trim(),
        onboarding_intent: intent,
        notification_prefs: { email_reminders: emailReminders },
      }),
    onSuccess: (nextSession) => {
      applySession(nextSession);
      setSavedNotice(true);
      window.setTimeout(() => setSavedNotice(false), 3000);
    },
  });

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    setSavedNotice(false);
    saveMutation.mutate();
  };

  return (
    <Stack spacing={3} maxWidth={760}>
      <PageHeader
        title="Mi Perfil Personal"
        subtitle="Administra tu cuenta personal de acceso. Esta identidad te permite operar uno o múltiples OTECs sin duplicar cuentas."
      />

      <Paper variant="outlined" sx={{ p: 3 }}>
        <Stack spacing={3} component="form" onSubmit={handleSubmit}>
          <Stack direction="row" spacing={2} alignItems="center">
            <Avatar
              src={user?.avatar_url ?? undefined}
              alt={user?.full_name ?? user?.email ?? 'Usuario'}
              imgProps={{ referrerPolicy: 'no-referrer' }}
              sx={{ width: 52, height: 52, bgcolor: tokens.colors.ink, fontWeight: 700 }}
            >
              {(user?.full_name || user?.email || 'U')[0].toUpperCase()}
            </Avatar>
            <Box>
              <Typography variant="subtitle1" fontWeight={700}>
                {user?.full_name || 'Usuario Google'}
              </Typography>
              <Typography variant="body2" color="text.secondary">
                {user?.email}
              </Typography>
            </Box>
          </Stack>

          <Divider />

          <Typography variant="h6">Seguridad</Typography>
          <Button onClick={() => sessions.mutate({ action: 'list' })}>Ver sesiones activas</Button>
          {sessions.data?.map((x) => (
            <Stack key={x.id} direction="row" alignItems="center" spacing={2}>
              <Typography>{new Date(x.seen).toLocaleString('es-CL')}</Typography>
              {x.current ? (
                'Sesión actual'
              ) : (
                <Button onClick={() => sessions.mutate({ action: 'remove', id: x.id })}>
                  Cerrar sesión
                </Button>
              )}
            </Stack>
          ))}
          {sessions.isError && <Alert severity="error">No pudimos actualizar las sesiones.</Alert>}
          <Button onClick={() => sessions.mutate({ action: 'all' })}>
            Cerrar todas las sesiones
          </Button>
          {savedNotice && <Alert severity="success">Perfil actualizado correctamente.</Alert>}
          {saveMutation.isError && (
            <Alert severity="error">{getErrorMessage(saveMutation.error)}</Alert>
          )}

          <TextField
            label="Nombre completo"
            value={fullName}
            onChange={(e) => setFullName(e.target.value)}
            required
            fullWidth
          />

          <TextField
            label="Teléfono / WhatsApp (opcional)"
            placeholder="+56 9 1234 5678"
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
            fullWidth
            helperText="Opcional para coordinación de soporte y alertas de auditoría."
          />

          <TextField
            select
            label="Perfil principal de uso"
            value={intent}
            onChange={(e) => setIntent(e.target.value as OnboardingIntent)}
            fullWidth
            helperText="Define tu experiencia inicial cuando no tengas un OTEC seleccionado."
          >
            <MenuItem value="otec_owner">Dueño / Equipo interno de OTEC</MenuItem>
            <MenuItem value="consultant">Consultor / Auditor Interno NCh 2728</MenuItem>
          </TextField>

          <FormControlLabel
            control={
              <Switch
                checked={emailReminders}
                onChange={(e) => setEmailReminders(e.target.checked)}
              />
            }
            label="Recibir recordatorios diarios de vencimientos NCh 2728 (relatores, proveedores, eficacia CAPA)"
          />

          <Box>
            <Button
              type="submit"
              variant="contained"
              startIcon={<SaveOutlinedIcon fontSize="small" />}
              disabled={saveMutation.isPending}
            >
              {saveMutation.isPending ? 'Guardando…' : 'Guardar cambios'}
            </Button>
          </Box>
        </Stack>
      </Paper>

      <Paper variant="outlined" sx={{ p: 3 }}>
        <Stack spacing={1.5}>
          <Typography variant="subtitle1" fontWeight={700}>
            OTECs vinculados a tu cuenta ({organizations.length})
          </Typography>
          {organizations.length === 0 ? (
            <Typography variant="body2" color="text.secondary">
              Aún no estás vinculado a ningún OTEC.
            </Typography>
          ) : (
            <Stack divider={<Divider />} spacing={1.25}>
              {organizations.map((org) => {
                const roleMeta = org.role
                  ? (ROLE_DISPLAY[org.role] ?? { label: org.role, color: 'default' as const })
                  : { label: 'Miembro', color: 'default' as const };
                return (
                  <Stack
                    key={org.id}
                    direction="row"
                    justifyContent="space-between"
                    alignItems="center"
                    spacing={2}
                    py={0.5}
                  >
                    <Box>
                      <Typography variant="body2" fontWeight={600}>
                        {org.brand_name || org.legal_name}
                      </Typography>
                      <Typography variant="caption" color="text.secondary" sx={monoSx}>
                        RUT {org.rut}
                      </Typography>
                    </Box>
                    <Chip
                      size="small"
                      label={roleMeta.label}
                      color={roleMeta.color}
                      variant="outlined"
                    />
                  </Stack>
                );
              })}
            </Stack>
          )}
        </Stack>
      </Paper>
    </Stack>
  );
}
