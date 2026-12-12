import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Alert,
  Box,
  Button,
  Chip,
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
import AutoAwesomeOutlinedIcon from '@mui/icons-material/AutoAwesomeOutlined';
import AddIcon from '@mui/icons-material/Add';
import DeleteOutlineIcon from '@mui/icons-material/DeleteOutline';
import LockOutlinedIcon from '@mui/icons-material/LockOutlined';
import PrintOutlinedIcon from '@mui/icons-material/PrintOutlined';
import SaveOutlinedIcon from '@mui/icons-material/SaveOutlined';
import { api } from '@/api/endpoints';
import type { ManagementReview, ManagementReviewDecision } from '@/domain/nch2728';
import { formatManagementReviewInputKey } from '@/domain/statusLabels';
import { SectionSkeleton } from '@/components/ui/LoadingSkeleton';
import { tabularSx, tokens } from '@/theme/tokens';

function formatInputValue(value: unknown): string {
  if (value == null) return '—';
  if (typeof value === 'boolean') return value ? 'Sí' : 'No';
  if (typeof value === 'number' || typeof value === 'string') {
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
  const inputEntries = Object.entries(activeReview?.inputs ?? {});

  return (
    <Stack spacing={2.5}>
      <Stack
        direction={{ xs: 'column', sm: 'row' }}
        justifyContent="space-between"
        alignItems={{ xs: 'stretch', sm: 'center' }}
        spacing={2}
        className="no-print"
      >
        <Stack direction="row" spacing={1.5} alignItems="center">
          <FormControl size="small" sx={{ minWidth: 112 }}>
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
              startIcon={<AutoAwesomeOutlinedIcon />}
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
              startIcon={<PrintOutlinedIcon />}
              onClick={() => window.print()}
            >
              Imprimir Acta
            </Button>
          )}
        </Stack>
      </Stack>

      {feedback && (
        <Alert severity="success" className="no-print" onClose={() => setFeedback(null)}>
          {feedback}
        </Alert>
      )}

      {(generateMutation.isError || updateMutation.isError || approveMutation.isError) && (
        <Alert severity="error" className="no-print">
          Ocurrió un error al procesar el Acta de Revisión por la Dirección.
        </Alert>
      )}

      {reviewsQuery.isLoading ? (
        <SectionSkeleton lines={4} />
      ) : !activeReview ? (
        <Alert severity="info">
          No existe un Acta de Revisión por la Dirección para {year}. Haz clic en{' '}
          <strong>Generar Acta Anual</strong> para consolidar automáticamente los cursos, KPIs,
          encuestas, CAPAs y auditorías internas del año.
        </Alert>
      ) : (
        <Paper variant="outlined" sx={{ p: { xs: 2.5, sm: 3.5 } }}>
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

            {/* Auto-aggregated annual inputs — Unified hairline grid (no nested Paper) */}
            <Box>
              <Typography variant="subtitle1" sx={{ mb: 1.5 }}>
                Entradas Consolidadas del Período ({activeReview.year})
              </Typography>
              {inputEntries.length > 0 && (
                <Box
                  sx={{
                    display: 'grid',
                    gridTemplateColumns: {
                      xs: '1fr',
                      sm: 'repeat(2, 1fr)',
                      md: 'repeat(3, 1fr)',
                    },
                    gap: '1px',
                    bgcolor: tokens.colors.border,
                    border: `1px solid ${tokens.colors.border}`,
                    borderRadius: `${tokens.radii.sm}px`,
                    overflow: 'hidden',
                  }}
                >
                  {inputEntries.map(([key, val]) => (
                    <Box
                      key={key}
                      sx={{
                        bgcolor: tokens.colors.surface,
                        p: 1.75,
                      }}
                    >
                      <Typography variant="caption" color="text.secondary" display="block">
                        {formatManagementReviewInputKey(key)}
                      </Typography>
                      <Typography
                        variant="body1"
                        fontWeight={600}
                        sx={{ ...tabularSx, mt: 0.25, wordBreak: 'break-word' }}
                      >
                        {formatInputValue(val)}
                      </Typography>
                    </Box>
                  ))}
                </Box>
              )}
            </Box>

            <Divider />

            {/* Strategic Decisions — Clean divided rows (no nested Paper) */}
            <Stack spacing={1.75}>
              <Stack direction="row" justifyContent="space-between" alignItems="center">
                <Typography variant="subtitle1">Decisiones y Acuerdos Estratégicos</Typography>
                {!isApproved && (
                  <Button
                    size="small"
                    className="no-print"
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
                  Sin acuerdos registrados todavía. Agrega las decisiones estratégicas y recursos
                  asignados para el próximo ciclo.
                </Typography>
              ) : (
                <Stack
                  divider={<Divider />}
                  sx={{
                    border: `1px solid ${tokens.colors.border}`,
                    borderRadius: `${tokens.radii.sm}px`,
                    bgcolor: tokens.colors.canvas,
                  }}
                >
                  {decisions.map((d, idx) => (
                    <Box key={idx} sx={{ p: 2 }}>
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
                              className="no-print"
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
                    </Box>
                  ))}
                </Stack>
              )}

              {!isApproved && (
                <Stack
                  direction="row"
                  spacing={1.5}
                  justifyContent="flex-end"
                  className="no-print"
                  sx={{ pt: 1 }}
                >
                  <Button
                    variant="outlined"
                    startIcon={<SaveOutlinedIcon />}
                    disabled={updateMutation.isPending}
                    onClick={() => updateMutation.mutate(activeReview.id)}
                  >
                    Guardar Decisiones
                  </Button>
                  <Button
                    variant="contained"
                    color="success"
                    startIcon={<LockOutlinedIcon />}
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
