import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Alert,
  Box,
  Button,
  Chip,
  CircularProgress,
  Divider,
  FormControl,
  IconButton,
  InputLabel,
  MenuItem,
  Paper,
  Select,
  Stack,
  TextField,
  Typography,
} from '@mui/material';
import AutoAwesomeIcon from '@mui/icons-material/AutoAwesome';
import AddIcon from '@mui/icons-material/Add';
import DeleteOutlineIcon from '@mui/icons-material/DeleteOutline';
import LockIcon from '@mui/icons-material/Lock';
import PrintIcon from '@mui/icons-material/Print';
import SaveIcon from '@mui/icons-material/Save';
import { api } from '@/api/endpoints';
import type { ManagementReview, ManagementReviewDecision } from '@/domain/nch2728';

function formatInputValue(value: unknown): string {
  if (value == null) return '—';
  if (typeof value === 'number' || typeof value === 'string' || typeof value === 'boolean') {
    return String(value);
  }
  return JSON.stringify(value);
}

export function ManagementReviewTab() {
  const currentYear = new Date().getFullYear();
  const [year, setYear] = useState<number>(currentYear);
  const [draftDecisions, setDraftDecisions] = useState<ManagementReviewDecision[] | null>(null);
  const [draftHeldOn, setDraftHeldOn] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  const queryClient = useQueryClient();

  const reviewsQuery = useQuery({
    queryKey: ['management-reviews'],
    queryFn: () => api.listManagementReviews(),
  });

  const reviews = reviewsQuery.data?.data ?? [];
  const activeReview: ManagementReview | undefined = reviews.find((r) => r.year === year);
  const isApproved = Boolean(activeReview?.approved_at);

  const decisions = draftDecisions ?? activeReview?.decisions ?? [];
  const heldOn = draftHeldOn ?? activeReview?.held_on ?? new Date().toISOString().slice(0, 10);

  const generateMutation = useMutation({
    mutationFn: () => api.generateManagementReview({ year }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['management-reviews'] });
      queryClient.invalidateQueries({ queryKey: ['readiness'] });
      setDraftDecisions(null);
      setDraftHeldOn(null);
      setFeedback(`Acta Anual de Revisión por la Dirección ${year} generada con datos en vivo.`);
    },
  });

  const updateMutation = useMutation({
    mutationFn: (id: string) =>
      api.updateManagementReview(id, { held_on: heldOn || null, decisions }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['management-reviews'] });
      setDraftDecisions(null);
      setDraftHeldOn(null);
      setFeedback('Decisiones estratégicas guardadas.');
    },
  });

  const approveMutation = useMutation({
    mutationFn: (id: string) => api.approveManagementReview(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['management-reviews'] });
      queryClient.invalidateQueries({ queryKey: ['readiness'] });
      setFeedback('Acta aprobada y bloqueada con sello de auditoría.');
    },
  });

  const yearOptions = [currentYear - 1, currentYear, currentYear + 1];

  return (
    <Stack spacing={2.5}>
      <Stack
        direction={{ xs: 'column', sm: 'row' }}
        justifyContent="space-between"
        alignItems={{ xs: 'stretch', sm: 'center' }}
        spacing={2}
      >
        <Stack direction="row" spacing={1.5} alignItems="center">
          <FormControl size="small" sx={{ minWidth: 120 }}>
            <InputLabel id="mr-year-label">Año</InputLabel>
            <Select
              labelId="mr-year-label"
              label="Año"
              value={year}
              onChange={(e) => {
                setYear(Number(e.target.value));
                setDraftDecisions(null);
                setDraftHeldOn(null);
              }}
            >
              {yearOptions.map((y) => (
                <MenuItem key={y} value={y}>
                  {y}
                </MenuItem>
              ))}
            </Select>
          </FormControl>

          {activeReview && (
            <Chip
              size="small"
              color={isApproved ? 'success' : 'warning'}
              label={
                isApproved
                  ? `Aprobada el ${new Date(activeReview.approved_at!).toLocaleDateString('es-CL')}`
                  : 'Borrador editable'
              }
            />
          )}
        </Stack>

        <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>
          {!isApproved && (
            <Button
              variant="contained"
              size="small"
              startIcon={<AutoAwesomeIcon />}
              disabled={generateMutation.isPending}
              onClick={() => generateMutation.mutate()}
            >
              Generar Acta Anual
            </Button>
          )}
          {activeReview && (
            <Button
              variant="outlined"
              size="small"
              startIcon={<PrintIcon />}
              onClick={() => window.print()}
            >
              Imprimir Acta
            </Button>
          )}
        </Stack>
      </Stack>

      {feedback && (
        <Alert severity="success" onClose={() => setFeedback(null)}>
          {feedback}
        </Alert>
      )}

      {(generateMutation.isError || updateMutation.isError || approveMutation.isError) && (
        <Alert severity="error">
          Ocurrió un error al procesar el Acta de Revisión por la Dirección.
        </Alert>
      )}

      {reviewsQuery.isLoading ? (
        <Stack direction="row" spacing={2} alignItems="center">
          <CircularProgress size={22} />
          <Typography variant="body2">Cargando Revisiones por la Dirección…</Typography>
        </Stack>
      ) : !activeReview ? (
        <Alert severity="info">
          No existe un Acta de Revisión por la Dirección para {year}. Haz clic en{' '}
          <strong>Generar Acta Anual</strong> para consolidar automáticamente los cursos, KPIs,
          encuestas, CAPAs y auditorías internas del año.
        </Alert>
      ) : (
        <Paper variant="outlined" sx={{ p: 3 }}>
          <Stack spacing={3}>
            <Stack
              direction={{ xs: 'column', sm: 'row' }}
              justifyContent="space-between"
              alignItems={{ xs: 'flex-start', sm: 'center' }}
              spacing={2}
            >
              <Box>
                <Typography variant="h6">
                  Acta de Revisión por la Dirección — Ciclo {activeReview.year}
                </Typography>
                <Typography variant="body2" color="text.secondary">
                  Cláusula 9.3 NCh 2728:2015
                </Typography>
              </Box>
              <TextField
                label="Fecha de realización"
                type="date"
                size="small"
                value={heldOn}
                onChange={(e) => setDraftHeldOn(e.target.value)}
                InputLabelProps={{ shrink: true }}
                disabled={isApproved}
              />
            </Stack>

            <Divider />

            {/* Auto-aggregated annual inputs */}
            <Box>
              <Typography variant="subtitle1" fontWeight={600} gutterBottom>
                Entradas Consolidadas del Período ({activeReview.year})
              </Typography>
              <Box
                sx={{
                  display: 'grid',
                  gridTemplateColumns: { xs: '1fr', sm: 'repeat(2, 1fr)', md: 'repeat(3, 1fr)' },
                  gap: 1.5,
                }}
              >
                {Object.entries(activeReview.inputs ?? {}).map(([key, val]) => (
                  <Paper key={key} variant="outlined" sx={{ p: 1.5 }}>
                    <Typography variant="caption" color="text.secondary" display="block">
                      {key.replace(/_/g, ' ')}
                    </Typography>
                    <Typography variant="body2" fontWeight={600} sx={{ wordBreak: 'break-word' }}>
                      {formatInputValue(val)}
                    </Typography>
                  </Paper>
                ))}
              </Box>
            </Box>

            <Divider />

            {/* Strategic Decisions */}
            <Stack spacing={1.5}>
              <Stack direction="row" justifyContent="space-between" alignItems="center">
                <Typography variant="subtitle1" fontWeight={600}>
                  Decisiones y Acuerdos Estratégicos
                </Typography>
                {!isApproved && (
                  <Button
                    size="small"
                    startIcon={<AddIcon />}
                    onClick={() =>
                      setDraftDecisions([
                        ...decisions,
                        { topic: '', decision: '', owner: '', due_date: '' },
                      ])
                    }
                  >
                    Agregar Acuerdo
                  </Button>
                )}
              </Stack>

              {decisions.length === 0 ? (
                <Typography variant="body2" color="text.secondary">
                  Sin acuerdos registrados todavía.
                </Typography>
              ) : (
                decisions.map((d, idx) => (
                  <Paper key={idx} variant="outlined" sx={{ p: 2 }}>
                    <Stack spacing={1.5}>
                      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5}>
                        <TextField
                          label="Tema"
                          size="small"
                          value={d.topic}
                          onChange={(e) => {
                            const next = [...decisions];
                            next[idx] = { ...next[idx], topic: e.target.value };
                            setDraftDecisions(next);
                          }}
                          disabled={isApproved}
                          fullWidth
                        />
                        <TextField
                          label="Responsable"
                          size="small"
                          value={d.owner}
                          onChange={(e) => {
                            const next = [...decisions];
                            next[idx] = { ...next[idx], owner: e.target.value };
                            setDraftDecisions(next);
                          }}
                          disabled={isApproved}
                          fullWidth
                        />
                        <TextField
                          label="Fecha compromiso"
                          type="date"
                          size="small"
                          value={d.due_date}
                          onChange={(e) => {
                            const next = [...decisions];
                            next[idx] = { ...next[idx], due_date: e.target.value };
                            setDraftDecisions(next);
                          }}
                          InputLabelProps={{ shrink: true }}
                          disabled={isApproved}
                          sx={{ minWidth: 165 }}
                        />
                        {!isApproved && (
                          <IconButton
                            size="small"
                            onClick={() =>
                              setDraftDecisions(decisions.filter((_, i) => i !== idx))
                            }
                            aria-label="Eliminar acuerdo"
                          >
                            <DeleteOutlineIcon fontSize="small" />
                          </IconButton>
                        )}
                      </Stack>
                      <TextField
                        label="Decisión / Compromiso"
                        size="small"
                        multiline
                        rows={2}
                        value={d.decision}
                        onChange={(e) => {
                          const next = [...decisions];
                          next[idx] = { ...next[idx], decision: e.target.value };
                          setDraftDecisions(next);
                        }}
                        disabled={isApproved}
                        fullWidth
                      />
                    </Stack>
                  </Paper>
                ))
              )}

              {!isApproved && (
                <Stack direction="row" spacing={1.5} justifyContent="flex-end" sx={{ pt: 1 }}>
                  <Button
                    variant="outlined"
                    startIcon={<SaveIcon />}
                    disabled={updateMutation.isPending}
                    onClick={() => updateMutation.mutate(activeReview.id)}
                  >
                    Guardar Decisiones
                  </Button>
                  <Button
                    variant="contained"
                    color="success"
                    startIcon={<LockIcon />}
                    disabled={approveMutation.isPending}
                    onClick={() => approveMutation.mutate(activeReview.id)}
                  >
                    Aprobar y Bloquear Acta
                  </Button>
                </Stack>
              )}
            </Stack>
          </Stack>
        </Paper>
      )}
    </Stack>
  );
}
