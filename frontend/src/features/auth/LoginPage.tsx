import { useCallback, useEffect, useRef, useState } from 'react';
import { Link as RouterLink, Navigate, useNavigate, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery } from '@tanstack/react-query';
import {
  Alert,
  Box,
  Button,
  CircularProgress,
  Divider,
  Link,
  Paper,
  Stack,
  Typography,
} from '@mui/material';
import LockOutlinedIcon from '@mui/icons-material/LockOutlined';
import VerifiedUserOutlinedIcon from '@mui/icons-material/VerifiedUserOutlined';
import { ApiError } from '@/api/client';
import { api } from '@/api/endpoints';
import { useAuth } from '@/app/AuthContext';
import { useGoogleIdentityScript } from './useGoogleIdentityScript';

const ENV_FALLBACK_CLIENT_ID: string =
  (import.meta.env.VITE_GOOGLE_CLIENT_ID as string | undefined) ?? '';

/** Prevents open-redirect attacks by allowing only single-slash internal paths. */
export function sanitizeNextPath(raw: string | null): string {
  if (!raw) return '/';
  const trimmed = raw.trim();
  if (
    !trimmed.startsWith('/') ||
    trimmed.startsWith('//') ||
    trimmed.startsWith('/ingresar') ||
    trimmed.startsWith('/login')
  ) {
    return '/';
  }
  return trimmed;
}

function getErrorMessage(err: unknown): string {
  if (err instanceof ApiError) return err.message;
  if (err instanceof Error) return err.message;
  return 'No fue posible iniciar sesión con Google. Intenta nuevamente.';
}

export function LoginPage() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const nextPath = sanitizeNextPath(searchParams.get('next'));
  const { isAuthenticated, isLoading: authLoading, needsOrganizationSetup, applySession } =
    useAuth();

  const gisStatus = useGoogleIdentityScript();
  const buttonContainerRef = useRef<HTMLDivElement | null>(null);
  const [authError, setAuthError] = useState<string | null>(null);

  const nonceQuery = useQuery({
    queryKey: ['auth', 'nonce'],
    enabled: !authLoading && !isAuthenticated,
    staleTime: 0,
    gcTime: 0,
    retry: 1,
    refetchOnWindowFocus: false,
    queryFn: () => api.authIssueNonce(),
  });

  const loginMutation = useMutation({
    mutationFn: (credential: string) => api.authGoogleLogin({ credential }),
    onSuccess: (session) => {
      setAuthError(null);
      applySession(session);
      if (session.needs_organization_setup) {
        navigate('/crear-otec', { replace: true });
      } else {
        navigate(nextPath, { replace: true });
      }
    },
    onError: (err) => {
      setAuthError(getErrorMessage(err));
      // Refresh single-use server nonce after a failed attempt.
      void nonceQuery.refetch();
    },
  });

  const handleCredential = useCallback(
    (credential?: string) => {
      if (!credential) {
        setAuthError('Google no devolvió una credencial válida. Intenta nuevamente.');
        return;
      }
      setAuthError(null);
      loginMutation.mutate(credential);
    },
    [loginMutation],
  );

  const googleClientId = (
    nonceQuery.data?.google_client_id || ENV_FALLBACK_CLIENT_ID
  ).trim();
  const serverNonce = nonceQuery.data?.nonce;

  useEffect(() => {
    if (
      gisStatus !== 'ready' ||
      !googleClientId ||
      !serverNonce ||
      !buttonContainerRef.current ||
      !window.google?.accounts?.id
    ) {
      return;
    }

    const container = buttonContainerRef.current;
    container.innerHTML = '';

    window.google.accounts.id.initialize({
      client_id: googleClientId,
      nonce: serverNonce,
      ux_mode: 'popup',
      auto_select: false,
      cancel_on_tap_outside: true,
      context: 'signin',
      callback: (res) => handleCredential(res.credential),
    });

    window.google.accounts.id.renderButton(container, {
      type: 'standard',
      theme: 'outline',
      size: 'large',
      text: 'continue_with',
      shape: 'rectangular',
      logo_alignment: 'left',
      width: 340,
      locale: 'es_CL',
    });
  }, [gisStatus, googleClientId, serverNonce, handleCredential]);

  if (!authLoading && isAuthenticated) {
    return <Navigate to={needsOrganizationSetup ? '/crear-otec' : nextPath} replace />;
  }

  return (
    <Box maxWidth={460} mx="auto" mt={{ xs: 2, sm: 5 }}>
      <Paper variant="outlined" sx={{ p: { xs: 3, sm: 4 } }}>
        <Stack spacing={3} alignItems="center" textAlign="center">
          <Box
            sx={{
              width: 48,
              height: 48,
              borderRadius: 2,
              bgcolor: 'primary.main',
              color: 'primary.contrastText',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            <LockOutlinedIcon />
          </Box>

          <Box>
            <Typography variant="h5" fontWeight={700}>
              Ingresar a OTEC Al Día
            </Typography>
            <Typography variant="body2" color="text.secondary" mt={0.75}>
              Gestión operacional diaria y cumplimiento NCh 2728:2015 para OTECs y consultores en
              Chile.
            </Typography>
          </Box>

          {authError && (
            <Alert severity="error" sx={{ width: '100%', textAlign: 'left' }}>
              {authError}
            </Alert>
          )}

          {nonceQuery.isError && (
            <Alert
              severity="error"
              sx={{ width: '100%', textAlign: 'left' }}
              action={
                <Button color="inherit" size="small" onClick={() => void nonceQuery.refetch()}>
                  Reintentar
                </Button>
              }
            >
              No se pudo iniciar el protocolo seguro con el servidor (
              {getErrorMessage(nonceQuery.error)}).
            </Alert>
          )}

          {gisStatus === 'error' && (
            <Alert severity="warning" sx={{ width: '100%', textAlign: 'left' }}>
              No se pudo cargar Google Identity Services. Verifica que tu navegador o bloqueador no
              impida conexiones a <code>accounts.google.com</code>.
            </Alert>
          )}

          {nonceQuery.isSuccess && !googleClientId && (
            <Alert severity="info" sx={{ width: '100%', textAlign: 'left' }}>
              Falta configurar <code>GOOGLE_CLIENT_ID</code> en el servidor (o{' '}
              <code>/otec-aldia/&lt;stage&gt;/auth/google-client-id</code> en AWS SSM) para habilitar
              el botón de Google.
            </Alert>
          )}

          <Box
            sx={{
              minHeight: 52,
              width: '100%',
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            {(nonceQuery.isLoading || loginMutation.isPending || gisStatus === 'loading') && (
              <Stack direction="row" spacing={1.5} alignItems="center" mb={1}>
                <CircularProgress size={22} />
                <Typography variant="body2" color="text.secondary">
                  {loginMutation.isPending
                    ? 'Verificando cuenta de Google…'
                    : 'Preparando inicio de sesión seguro…'}
                </Typography>
              </Stack>
            )}

            <Box
              ref={buttonContainerRef}
              data-testid="google-signin-button"
              sx={{
                display: loginMutation.isPending ? 'none' : 'flex',
                justifyContent: 'center',
              }}
            />
          </Box>

          <Stack
            direction="row"
            spacing={1}
            alignItems="center"
            sx={{ color: 'text.secondary', px: 1 }}
          >
            <VerifiedUserOutlinedIcon fontSize="small" color="success" />
            <Typography variant="caption" textAlign="left">
              Protegido con OAuth 2.0 / OpenID Connect (Google JWKS + nonce criptográfico) y sesión
              JWT en cookie <code>HttpOnly</code>.
            </Typography>
          </Stack>

          <Divider flexItem />

          <Typography variant="body2" color="text.secondary">
            ¿Quieres evaluar tu cumplimiento antes de registrarte?{' '}
            <Link component={RouterLink} to="/autodiagnostico" underline="hover" fontWeight={600}>
              Haz el Autodiagnóstico NCh 2728 gratis
            </Link>
          </Typography>
        </Stack>
      </Paper>
    </Box>
  );
}
