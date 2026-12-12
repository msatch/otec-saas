import { useParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import {
  Alert,
  Box,
  Chip,
  Divider,
  Paper,
  Stack,
  Typography,
} from '@mui/material';
import VerifiedIcon from '@mui/icons-material/Verified';
import ErrorOutlineIcon from '@mui/icons-material/ErrorOutline';
import { api } from '@/api/endpoints';
import { ApiError } from '@/api/client';
import { SectionSkeleton } from '@/components/ui/LoadingSkeleton';
import { monoSx, tabularSx } from '@/theme/tokens';

function getErrorMessage(err: unknown): string {
  if (err instanceof ApiError) {
    if (err.status === 404) {
      return 'No se encontró ningún diploma registrado con ese código de verificación.';
    }
    return err.message;
  }
  if (err instanceof Error) return err.message;
  return 'No se pudo verificar el diploma en este momento.';
}

export function VerifyDiplomaPage() {
  const { diplomaCode = '' } = useParams<{ diplomaCode: string }>();

  const verifyQuery = useQuery({
    queryKey: ['public-verify-diploma', diplomaCode],
    queryFn: () => api.publicVerifyDiploma(diplomaCode),
    enabled: Boolean(diplomaCode),
    retry: false,
  });

  if (verifyQuery.isLoading) {
    return (
      <Box maxWidth={600} mx="auto">
        <SectionSkeleton lines={4} />
      </Box>
    );
  }

  if (verifyQuery.isError || !verifyQuery.data || !verifyQuery.data.valid) {
    return (
      <Box maxWidth={600} mx="auto">
        <Paper variant="outlined" sx={{ p: 4, textAlign: 'center' }}>
          <Stack spacing={2} alignItems="center">
            <ErrorOutlineIcon color="error" sx={{ fontSize: 48 }} />
            <Typography variant="h6">Diploma No Verificado</Typography>
            <Alert severity="error" sx={{ width: '100%', textAlign: 'left' }}>
              {verifyQuery.isError
                ? getErrorMessage(verifyQuery.error)
                : 'El código de diploma ingresado no es válido.'}
            </Alert>
          </Stack>
        </Paper>
      </Box>
    );
  }

  const d = verifyQuery.data;

  return (
    <Box maxWidth={640} mx="auto">
      <Paper variant="outlined" sx={{ p: { xs: 3, sm: 4 } }}>
        <Stack spacing={2.5}>
          <Stack
            direction={{ xs: 'column', sm: 'row' }}
            justifyContent="space-between"
            alignItems={{ xs: 'flex-start', sm: 'center' }}
            spacing={1.5}
          >
            <Stack direction="row" spacing={1.5} alignItems="center">
              <VerifiedIcon color="success" sx={{ fontSize: 36 }} />
              <Typography variant="h5" component="h1">
                Verificación de Diploma OTEC
              </Typography>
            </Stack>
            <Chip size="small" color="success" label="Certificado Auténtico" />
          </Stack>

          <Divider />

          <Stack spacing={2}>
            <Box>
              <Typography variant="caption" color="text.secondary">
                Código de Verificación
              </Typography>
              <Typography variant="body1" fontWeight={600} sx={monoSx}>
                {d.diploma_code}
              </Typography>
            </Box>

            <Box>
              <Typography variant="caption" color="text.secondary">
                Participante
              </Typography>
              <Typography variant="body1" fontWeight={600}>
                {d.participant_name}{' '}
                <Typography component="span" variant="body2" color="text.secondary" sx={monoSx}>
                  (RUT {d.participant_rut_masked})
                </Typography>
              </Typography>
            </Box>

            <Box>
              <Typography variant="caption" color="text.secondary">
                Curso de Capacitación
              </Typography>
              <Typography variant="body1" fontWeight={600}>
                {d.course_name}
              </Typography>
              <Typography variant="body2" color="text.secondary" sx={tabularSx}>
                Duración: {d.duration_hours} horas
                {d.sence_code ? (
                  <>
                    {' · Código SENCE: '}
                    <Typography component="span" variant="body2" sx={monoSx}>
                      {d.sence_code}
                    </Typography>
                  </>
                ) : null}
              </Typography>
            </Box>

            <Box>
              <Typography variant="caption" color="text.secondary">
                Fechas de Ejecución
              </Typography>
              <Typography variant="body2" sx={tabularSx}>
                {d.starts_on}
                {d.ends_on ? ` al ${d.ends_on}` : ''}
              </Typography>
            </Box>

            <Divider />

            <Box>
              <Typography variant="caption" color="text.secondary">
                Organismo Técnico de Capacitación (OTEC) Emisor
              </Typography>
              <Typography variant="body1" fontWeight={600}>
                {d.otec_legal_name}
              </Typography>
              <Typography variant="body2" color="text.secondary" sx={monoSx}>
                RUT OTEC: {d.otec_rut}
              </Typography>
            </Box>
          </Stack>
        </Stack>
      </Paper>
    </Box>
  );
}
