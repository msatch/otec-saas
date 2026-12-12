import { useParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import {
  Alert,
  Box,
  Chip,
  Divider,
  LinearProgress,
  Paper,
  Stack,
  Typography,
} from '@mui/material';
import VerifiedIcon from '@mui/icons-material/Verified';
import ErrorOutlineIcon from '@mui/icons-material/ErrorOutline';
import { api } from '@/api/endpoints';
import { ApiError } from '@/api/client';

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
      <Box maxWidth={600} mx="auto" p={3}>
        <LinearProgress />
      </Box>
    );
  }

  if (verifyQuery.isError || !verifyQuery.data || !verifyQuery.data.valid) {
    return (
      <Box maxWidth={600} mx="auto" p={3}>
        <Paper variant="outlined" sx={{ p: 4, textAlign: 'center' }}>
          <Stack spacing={2} alignItems="center">
            <ErrorOutlineIcon color="error" sx={{ fontSize: 52 }} />
            <Typography variant="h6" fontWeight={600}>
              Diploma No Verificado
            </Typography>
            <Alert severity="error" sx={{ width: '100%' }}>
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
    <Box maxWidth={640} mx="auto" p={{ xs: 2, sm: 3 }}>
      <Paper variant="outlined" sx={{ p: 4 }}>
        <Stack spacing={2.5}>
          <Stack direction="row" spacing={1.5} alignItems="center">
            <VerifiedIcon color="success" sx={{ fontSize: 40 }} />
            <Box>
              <Chip size="small" color="success" label="Certificado Auténtico" />
              <Typography variant="h5" fontWeight={700} mt={0.5}>
                Verificación de Diploma OTEC
              </Typography>
            </Box>
          </Stack>

          <Divider />

          <Stack spacing={1.5}>
            <Box>
              <Typography variant="caption" color="text.secondary">
                Código de Verificación
              </Typography>
              <Typography variant="body1" fontWeight={600}>
                {d.diploma_code}
              </Typography>
            </Box>

            <Box>
              <Typography variant="caption" color="text.secondary">
                Participante
              </Typography>
              <Typography variant="body1" fontWeight={600}>
                {d.participant_name} (RUT {d.participant_rut_masked})
              </Typography>
            </Box>

            <Box>
              <Typography variant="caption" color="text.secondary">
                Curso de Capacitación
              </Typography>
              <Typography variant="body1" fontWeight={600}>
                {d.course_name}
              </Typography>
              <Typography variant="body2" color="text.secondary">
                Duración: {d.duration_hours} horas
                {d.sence_code ? ` · Código SENCE: ${d.sence_code}` : ''}
              </Typography>
            </Box>

            <Box>
              <Typography variant="caption" color="text.secondary">
                Fechas de Ejecución
              </Typography>
              <Typography variant="body2">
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
              <Typography variant="body2" color="text.secondary">
                RUT OTEC: {d.otec_rut}
              </Typography>
            </Box>
          </Stack>
        </Stack>
      </Paper>
    </Box>
  );
}
