import { useState } from 'react';
import { Link as RouterLink } from 'react-router-dom';
import { useMutation, useQuery } from '@tanstack/react-query';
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
  LinearProgress,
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
import ShareOutlinedIcon from '@mui/icons-material/ShareOutlined';
import ContentCopyIcon from '@mui/icons-material/ContentCopy';
import CheckIcon from '@mui/icons-material/Check';
import OpenInNewIcon from '@mui/icons-material/OpenInNew';
import PollOutlinedIcon from '@mui/icons-material/PollOutlined';
import { api } from '@/api/endpoints';
import { QrCodeBox } from '@/components/QrCodeBox';
import type { CourseRun, SurveyLinksResult } from '@/domain/nch2728';
import { COURSE_RUN_STATUS_DISPLAY } from '@/domain/statusLabels';
import { PageHeader } from '@/components/ui/PageHeader';
import { TableEmptyRow } from '@/components/ui/EmptyState';
import { TableSkeleton } from '@/components/ui/LoadingSkeleton';
import { monoSx, tabularSx, tokens } from '@/theme/tokens';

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
      <PageHeader
        title="Encuestas de Satisfacción y Buzón de Reclamos"
        clauseTag="Cláusula 9.1"
        subtitle="Genera códigos QR y enlaces de WhatsApp sin inicio de sesión para participantes y empresas mandantes."
      />

      {/* Public Buzón de Reclamos */}
      <Paper variant="outlined" sx={{ p: { xs: 2.5, sm: 3 } }}>
        <Stack
          direction={{ xs: 'column', md: 'row' }}
          justifyContent="space-between"
          alignItems={{ xs: 'flex-start', md: 'center' }}
          spacing={2}
        >
          <Box sx={{ minWidth: 0 }}>
            <Typography variant="h6">Buzón de Reclamos y Sugerencias (Público)</Typography>
            <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5, maxWidth: '65ch' }}>
              Comparte este enlace en tu sitio web o correos. Cada reclamo crea automáticamente una
              No Conformidad con SLA de 15 días.
            </Typography>
            {buzonUrl && (
              <Box
                sx={{
                  mt: 1.25,
                  px: 1.5,
                  py: 0.75,
                  bgcolor: tokens.colors.surfaceSubtle,
                  border: `1px solid ${tokens.colors.border}`,
                  borderRadius: `${tokens.radii.sm}px`,
                  display: 'inline-block',
                  maxWidth: '100%',
                }}
              >
                <Typography
                  variant="caption"
                  sx={{ ...monoSx, wordBreak: 'break-all', color: 'text.primary' }}
                >
                  {buzonUrl}
                </Typography>
              </Box>
            )}
          </Box>
          <Stack direction="row" spacing={1} sx={{ flexShrink: 0 }}>
            <Button
              variant="outlined"
              size="small"
              disabled={!buzonUrl}
              startIcon={copiedBuzon ? <CheckIcon color="success" /> : <ContentCopyIcon />}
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
                endIcon={<OpenInNewIcon fontSize="small" />}
              >
                Abrir Buzón
              </Button>
            )}
          </Stack>
        </Stack>
      </Paper>

      {/* Active / Recent Course Runs */}
      {runsQuery.isLoading ? (
        <TableSkeleton rows={4} />
      ) : runsQuery.isError ? (
        <Alert severity="error">No se pudieron cargar las ejecuciones de cursos.</Alert>
      ) : (
        <Paper variant="outlined" sx={{ overflow: 'hidden' }}>
          <Box sx={{ px: { xs: 2.5, sm: 3 }, py: 2 }}>
            <Typography variant="h6">Ejecuciones de Cursos ({runs.length})</Typography>
          </Box>
          <Divider />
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
                {runs.length === 0 ? (
                  <TableEmptyRow
                    colSpan={5}
                    icon={<PollOutlinedIcon fontSize="small" />}
                    title="Sin ejecuciones de cursos para encuestar"
                    description="Crea una ejecución en Cursos para generar códigos QR y enlaces de satisfacción de participantes y empresas."
                    action={
                      <Button component={RouterLink} to="/cursos" variant="outlined" size="small">
                        Ir a Cursos
                      </Button>
                    }
                  />
                ) : (
                  runs.map((run) => {
                    const statusInfo = COURSE_RUN_STATUS_DISPLAY[run.status] ?? {
                      label: run.status,
                      color: 'default' as const,
                    };
                    return (
                      <TableRow key={run.id} hover>
                        <TableCell>
                          <Typography variant="body2" fontWeight={600}>
                            {run.course_name ?? run.course_id}
                          </Typography>
                          {run.sence_code && (
                            <Typography variant="caption" color="text.secondary" sx={monoSx}>
                              Código SENCE: {run.sence_code}
                            </Typography>
                          )}
                        </TableCell>
                        <TableCell>{run.client_company ?? '—'}</TableCell>
                        <TableCell sx={tabularSx}>
                          {run.starts_on}
                          {run.ends_on ? ` al ${run.ends_on}` : ''}
                        </TableCell>
                        <TableCell>
                          <Chip size="small" label={statusInfo.label} color={statusInfo.color} />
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
                    );
                  })
                )}
              </TableBody>
            </Table>
          </TableContainer>
        </Paper>
      )}

      {/* QR & WhatsApp Dialog */}
      <Dialog open={Boolean(selectedRun)} onClose={handleCloseDialog} maxWidth="md" fullWidth>
        <DialogTitle>
          QR y Enlaces de Encuesta — {selectedRun?.course_name ?? selectedRun?.course_id}
        </DialogTitle>
        <DialogContent dividers>
          {generateMutation.isPending ? (
            <Stack spacing={1.5} sx={{ py: 2 }}>
              <LinearProgress />
              <Typography variant="body2" color="text.secondary" textAlign="center">
                Generando enlaces firmados y códigos QR…
              </Typography>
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
                    startIcon={<ShareOutlinedIcon />}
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
                    startIcon={<ShareOutlinedIcon />}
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
