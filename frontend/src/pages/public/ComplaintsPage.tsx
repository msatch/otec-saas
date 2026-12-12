import { useState } from 'react';
import { useParams } from 'react-router-dom';
import { useMutation, useQuery } from '@tanstack/react-query';
import {
  Alert,
  Box,
  Button,
  Divider,
  FormControl,
  InputLabel,
  MenuItem,
  Paper,
  Select,
  Stack,
  TextField,
  Typography,
} from '@mui/material';
import CheckCircleOutlineIcon from '@mui/icons-material/CheckCircleOutline';
import { api } from '@/api/endpoints';
import type { ComplaintKind, SubmitComplaintResult } from '@/domain/nch2728';
import { SectionSkeleton } from '@/components/ui/LoadingSkeleton';
import { monoSx, tabularSx, tokens } from '@/theme/tokens';

export function ComplaintsPage() {
  const { orgSlug = '' } = useParams<{ orgSlug: string }>();

  const [kind, setKind] = useState<ComplaintKind>('reclamo');
  const [description, setDescription] = useState('');
  const [contact, setContact] = useState('');
  const [result, setResult] = useState<SubmitComplaintResult | null>(null);

  const orgQuery = useQuery({
    queryKey: ['public-complaints-org', orgSlug],
    queryFn: () => api.publicGetComplaintOrg(orgSlug),
    enabled: Boolean(orgSlug),
    retry: false,
  });

  const submitMutation = useMutation({
    mutationFn: () =>
      api.publicSubmitComplaint(orgSlug, {
        kind,
        description: description.trim(),
        contact: contact.trim(),
      }),
    onSuccess: (data) => {
      setResult(data);
    },
  });

  const org = orgQuery.data;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!description.trim() || !contact.trim()) return;
    submitMutation.mutate();
  };

  if (orgQuery.isLoading) {
    return (
      <Box maxWidth={560} mx="auto">
        <SectionSkeleton lines={4} />
      </Box>
    );
  }

  return (
    <Box maxWidth={560} mx="auto">
      <Paper variant="outlined" sx={{ p: { xs: 2.5, sm: 3.5 } }}>
        {orgQuery.isError || !org ? (
          <Alert severity="error">
            No encontramos el OTEC solicitado. Verifica el enlace del Buzón de Reclamos.
          </Alert>
        ) : result ? (
          <Stack spacing={2.5} alignItems="center" textAlign="center">
            <CheckCircleOutlineIcon color="success" sx={{ fontSize: 44 }} />
            <Typography variant="h5">Solicitud registrada correctamente</Typography>
            <Typography variant="body2" color="text.secondary">
              Tu ingreso en <strong>{org.brand_name || org.legal_name}</strong> ha quedado
              respaldado en nuestro Sistema de Gestión de Calidad NCh 2728:2015.
            </Typography>
            <Box
              sx={{
                p: 2,
                width: '100%',
                textAlign: 'left',
                bgcolor: tokens.colors.canvas,
                border: `1px solid ${tokens.colors.border}`,
                borderRadius: `${tokens.radii.sm}px`,
              }}
            >
              <Stack spacing={0.75}>
                <Typography variant="body2">
                  <strong>N° de Ticket:</strong>{' '}
                  <Typography component="span" variant="body2" sx={monoSx}>
                    {result.ticket_id}
                  </Typography>
                </Typography>
                <Typography variant="body2" sx={tabularSx}>
                  <strong>Fecha compromiso de respuesta (SLA):</strong> {result.sla_due_on}
                </Typography>
              </Stack>
            </Box>
          </Stack>
        ) : (
          <Box component="form" onSubmit={handleSubmit}>
            <Stack spacing={2.5}>
              <Box>
                <Typography variant="h5" component="h1">
                  Buzón de Reclamos y Sugerencias
                </Typography>
                <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>
                  <strong>{org.brand_name || org.legal_name}</strong> · Canal oficial de atención
                  NCh 2728:2015 con seguimiento y plazo formal de respuesta.
                </Typography>
              </Box>

              <Divider />

              <FormControl size="small" fullWidth>
                <InputLabel id="complaint-kind-label">Tipo de ingreso</InputLabel>
                <Select
                  labelId="complaint-kind-label"
                  label="Tipo de ingreso"
                  value={kind}
                  onChange={(e) => setKind(e.target.value as ComplaintKind)}
                >
                  <MenuItem value="reclamo">Reclamo</MenuItem>
                  <MenuItem value="sugerencia">Sugerencia</MenuItem>
                  <MenuItem value="felicitacion">Felicitación</MenuItem>
                </Select>
              </FormControl>

              <TextField
                label="Descripción detallada"
                placeholder="Cuéntanos qué ocurrió, nombre del curso si aplica, y cómo podemos ayudarte…"
                multiline
                rows={4}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                required
                fullWidth
              />

              <TextField
                label="Correo electrónico o teléfono de contacto"
                placeholder="nombre@empresa.cl o +56 9 1234 5678"
                size="small"
                value={contact}
                onChange={(e) => setContact(e.target.value)}
                required
                fullWidth
              />

              {submitMutation.isError && (
                <Alert severity="error">
                  No se pudo registrar tu solicitud. Intenta nuevamente en unos minutos.
                </Alert>
              )}

              <Button
                type="submit"
                variant="contained"
                size="large"
                disabled={submitMutation.isPending || !description.trim() || !contact.trim()}
                fullWidth
              >
                {submitMutation.isPending ? 'Enviando…' : 'Enviar al Buzón'}
              </Button>
            </Stack>
          </Box>
        )}
      </Paper>
    </Box>
  );
}
