import { useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import {
  Alert,
  Box,
  Button,
  Chip,
  CircularProgress,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Divider,
  Paper,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  Typography,
} from '@mui/material';
import QrCode2Icon from '@mui/icons-material/QrCode2';
import ShareIcon from '@mui/icons-material/Share';
import ContentCopyIcon from '@mui/icons-material/ContentCopy';
import CheckIcon from '@mui/icons-material/Check';
import { api } from '@/api/endpoints';
import { QrCodeBox } from '@/components/QrCodeBox';
import type { CourseRun, SurveyLinksResult } from '@/domain/nch2728';

function toAbsoluteUrl(pathOrUrl: string): string {
  if (/^https?:\/\//i.test(pathOrUrl)) return pathOrUrl;
  return `${window.location.origin}${pathOrUrl.startsWith('/') ? '' : '/'}${pathOrUrl}`;
}

function buildWhatsAppUrl(courseName: string, url: string, audience: 'participante' | 'empresa') {
  const text =
    audience === 'participante'
      ? `Hola, te invitamos a responder la Encuesta de Satisfacción del curso "${courseName}". Toma menos de 1 minuto: ${url}`
      : `Estimado/a, agradecemos responder la Encuesta de Satisfacción Empresa Mandante del curso "${courseName}": ${url}`;
  return `https://wa.me/?text=${encodeURIComponent(text)}`;
}

export function SurveysPage() {
  const [selectedRun, setSelectedRun] = useState<CourseRun | null>(null);
  const [surveyLinks, setSurveyLinks] = useState<SurveyLinksResult | null>(null);
  const [copiedBuzon, setCopiedBuzon] = useState(false);

  const orgQuery = useQuery({
    queryKey: ['organization-current'],
    queryFn: () => api.getCurrentOrganization(),
  });

  const runsQuery = useQuery({
    queryKey: ['course-runs', 'surveys'],
    queryFn: () => api.listCourseRuns({ limit: 50 }),
  });

  const generateMutation = useMutation({
    mutationFn: (runId: string) => api.generateSurveyLinks(runId),
    onSuccess: (data) => {
      setSurveyLinks(data);
    },
  });

  const handleOpenDialog = (run: CourseRun) => {
    setSelectedRun(run);
    setSurveyLinks(null);
    generateMutation.mutate(run.id);
  };

  const handleCloseDialog = () => {
    setSelectedRun(null);
    setSurveyLinks(null);
    generateMutation.reset();
  };

  const buzonUrl = orgQuery.data?.slug
    ? toAbsoluteUrl(`/reclamos/${orgQuery.data.slug}`)
    : null;

  const handleCopyBuzon = async () => {
    if (!buzonUrl) return;
    try {
      await navigator.clipboard.writeText(buzonUrl);
      setCopiedBuzon(true);
      setTimeout(() => setCopiedBuzon(false), 2000);
    } catch {
      // Clipboard API unavailable
    }
  };

  const runs = runsQuery.data?.data ?? [];

  return (
    <Stack spacing={3}>
      <Box>
        <Typography variant="h4" fontWeight={600}>
          Encuestas de Satisfacción y Buzón de Reclamos
        </Typography>
        <Typography variant="body2" color="text.secondary">
          Genera códigos QR y enlaces de WhatsApp sin inicio de sesión para participantes y empresas
          mandantes (Cláusula 9.1 NCh 2728:2015).
        </Typography>
      </Box>

      {/* Public Buzón de Reclamos */}
      <Paper variant="outlined" sx={{ p: 2.5 }}>
        <Stack
          direction={{ xs: 'column', sm: 'row' }}
          justifyContent="space-between"
          alignItems={{ xs: 'flex-start', sm: 'center' }}
          spacing={2}
        >
          <Box>
            <Typography variant="subtitle1" fontWeight={600}>
              Buzón de Reclamos y Sugerencias (Público)
            </Typography>
            <Typography variant="body2" color="text.secondary">
              Comparte este enlace en tu sitio web o correos. Cada reclamo crea automáticamente una
              No Conformidad con SLA de 15 días.
            </Typography>
            {buzonUrl && (
              <Typography variant="body2" sx={{ mt: 0.5, fontFamily: 'monospace' }}>
                {buzonUrl}
              </Typography>
            )}
          </Box>
          <Stack direction="row" spacing={1}>
            <Button
              variant="outlined"
              size="small"
              disabled={!buzonUrl}
              startIcon={copiedBuzon ? <CheckIcon /> : <ContentCopyIcon />}
              onClick={handleCopyBuzon}
            >
              {copiedBuzon ? 'Copiado' : 'Copiar enlace'}
            </Button>
            {buzonUrl && (
              <Button
                component="a"
                href={buzonUrl}
                target="_blank"
                rel="noopener noreferrer"
                variant="contained"
                size="small"
              >
                Abrir Buzón
              </Button>
            )}
          </Stack>
        </Stack>
      </Paper>

      {/* Active / Recent Course Runs */}
      <Paper variant="outlined">
        <Box sx={{ p: 2.5, pb: 1.5 }}>
          <Typography variant="h6">Ejecuciones de Cursos</Typography>
        </Box>
        {runsQuery.isLoading ? (
          <Stack direction="row" spacing={2} alignItems="center" sx={{ p: 3 }}>
            <CircularProgress size={22} />
            <Typography variant="body2">Cargando ejecuciones de cursos…</Typography>
          </Stack>
        ) : runsQuery.isError ? (
          <Box sx={{ p: 2 }}>
            <Alert severity="error">No se pudieron cargar las ejecuciones de cursos.</Alert>
          </Box>
        ) : runs.length === 0 ? (
          <Box sx={{ p: 2 }}>
            <Alert severity="info">
              No hay ejecuciones de cursos registradas. Crea un curso en la sección Cursos para
              generar encuestas.
            </Alert>
          </Box>
        ) : (
          <TableContainer>
            <Table size="small">
              <TableHead>
                <TableRow>
                  <TableCell>Curso</TableCell>
                  <TableCell>Empresa Mandante</TableCell>
                  <TableCell>Fechas</TableCell>
                  <TableCell>Estado</TableCell>
                  <TableCell align="right">Encuestas QR / WhatsApp</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {runs.map((run) => (
                  <TableRow key={run.id} hover>
                    <TableCell>
                      <Typography variant="body2" fontWeight={500}>
                        {run.course_name ?? run.course_id}
                      </Typography>
                      {run.sence_code && (
                        <Typography variant="caption" color="text.secondary">
                          Código SENCE: {run.sence_code}
                        </Typography>
                      )}
                    </TableCell>
                    <TableCell>{run.client_company ?? '—'}</TableCell>
                    <TableCell>
                      {run.starts_on}
                      {run.ends_on ? ` al ${run.ends_on}` : ''}
                    </TableCell>
                    <TableCell>
                      <Chip
                        size="small"
                        label={
                          run.status === 'in_progress' || run.status === 'active'
                            ? 'En Ejecución'
                            : run.status === 'closed'
                              ? 'Cerrado'
                              : run.status === 'planned'
                                ? 'Planificado'
                                : run.status
                        }
                        color={
                          run.status === 'in_progress' || run.status === 'active'
                            ? 'info'
                            : run.status === 'closed'
                              ? 'success'
                              : 'default'
                        }
                      />
                    </TableCell>
                    <TableCell align="right">
                      <Button
                        size="small"
                        variant="outlined"
                        startIcon={<QrCode2Icon />}
                        onClick={() => handleOpenDialog(run)}
                      >
                        Generar / Ver QR y Enlace WhatsApp
                      </Button>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </TableContainer>
        )}
      </Paper>

      {/* QR & WhatsApp Dialog */}
      <Dialog open={Boolean(selectedRun)} onClose={handleCloseDialog} maxWidth="md" fullWidth>
        <DialogTitle>
          QR y Enlaces de Encuesta — {selectedRun?.course_name ?? selectedRun?.course_id}
        </DialogTitle>
        <DialogContent dividers>
          {generateMutation.isPending ? (
            <Stack direction="row" spacing={2} alignItems="center" sx={{ py: 3 }}>
              <CircularProgress size={24} />
              <Typography variant="body2">Generando enlaces y códigos QR…</Typography>
            </Stack>
          ) : generateMutation.isError ? (
            <Alert severity="error">
              No se pudieron generar los enlaces de encuesta. Intenta nuevamente.
            </Alert>
          ) : surveyLinks ? (
            <Stack spacing={3}>
              <Alert severity="info">
                {surveyLinks.expires_at ? (
                  <>
                    Los enlaces vencen el{' '}
                    <strong>{new Date(surveyLinks.expires_at).toLocaleDateString('es-CL')}</strong>.
                  </>
                ) : (
                  'Enlaces de encuesta activos.'
                )}
                {selectedRun?.unlock_diploma_on_survey
                  ? ' Este curso desbloquea el diploma automáticamente al responder la encuesta con RUT.'
                  : ''}
              </Alert>

              <Stack
                direction={{ xs: 'column', sm: 'row' }}
                spacing={3}
                divider={<Divider orientation="vertical" flexItem />}
                justifyContent="space-around"
              >
                <Stack spacing={1.5} alignItems="center">
                  <QrCodeBox
                    value={toAbsoluteUrl(surveyLinks.participant_survey_url)}
                    label="Encuesta Participantes"
                  />
                  <Button
                    component="a"
                    href={
                      surveyLinks.participant_whatsapp_url ||
                      buildWhatsAppUrl(
                        selectedRun?.course_name ?? 'Curso OTEC',
                        toAbsoluteUrl(surveyLinks.participant_survey_url),
                        'participante',
                      )
                    }
                    target="_blank"
                    rel="noopener noreferrer"
                    variant="contained"
                    color="success"
                    size="small"
                    startIcon={<ShareIcon />}
                  >
                    Compartir por WhatsApp
                  </Button>
                </Stack>

                <Stack spacing={1.5} alignItems="center">
                  <QrCodeBox
                    value={toAbsoluteUrl(surveyLinks.client_survey_url)}
                    label="Encuesta Empresa Mandante"
                  />
                  <Button
                    component="a"
                    href={buildWhatsAppUrl(
                      selectedRun?.course_name ?? 'Curso OTEC',
                      toAbsoluteUrl(surveyLinks.client_survey_url),
                      'empresa',
                    )}
                    target="_blank"
                    rel="noopener noreferrer"
                    variant="outlined"
                    color="success"
                    size="small"
                    startIcon={<ShareIcon />}
                  >
                    WhatsApp Empresa Mandante
                  </Button>
                </Stack>
              </Stack>
            </Stack>
          ) : null}
        </DialogContent>
        <DialogActions>
          <Button onClick={handleCloseDialog}>Cerrar</Button>
        </DialogActions>
      </Dialog>
    </Stack>
  );
}
