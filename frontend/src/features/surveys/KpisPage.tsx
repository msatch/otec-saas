import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Alert,
  Box,
  Button,
  Chip,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControl,
  IconButton,
  InputLabel,
  LinearProgress,
  MenuItem,
  Paper,
  Select,
  Stack,
  TextField,
  Tooltip,
  Typography,
} from '@mui/material';
import EditOutlinedIcon from '@mui/icons-material/EditOutlined';
import WarningAmberIcon from '@mui/icons-material/WarningAmber';
import { api } from '@/api/endpoints';
import type {
  LowScoreAlert,
  QualityObjective,
  QualityObjectiveOperator,
} from '@/domain/nch2728';
import { TRAFFIC_LIGHT_DISPLAY } from '@/domain/statusLabels';
import { PageHeader } from '@/components/ui/PageHeader';
import { SectionSkeleton } from '@/components/ui/LoadingSkeleton';
import { tabularSx, tokens } from '@/theme/tokens';

const MODALITY_LABELS: Record<string, string> = {
  presencial: 'Presencial',
  sincronico: 'Sincrónico (En vivo)',
  elearning: 'E-Learning',
};

export function KpisPage() {
  const currentYear = new Date().getFullYear();
  const [year, setYear] = useState<number>(currentYear);
  const queryClient = useQueryClient();

  // Edit objective dialog state
  const [editingObjective, setEditingObjective] = useState<QualityObjective | null>(null);
  const [editName, setEditName] = useState('');
  const [editTarget, setEditTarget] = useState<string>('85');
  const [editOperator, setEditOperator] = useState<QualityObjectiveOperator>('gte');

  // Quick CAPA creation from low-score alert
  const [capaAlert, setCapaAlert] = useState<LowScoreAlert | null>(null);
  const [capaDescription, setCapaDescription] = useState('');
  const [capaDueOn, setCapaDueOn] = useState('');
  const [capaSuccessMsg, setCapaSuccessMsg] = useState<string | null>(null);

  const summaryQuery = useQuery({
    queryKey: ['kpis-summary', year],
    queryFn: () => api.getKpiSummary(year),
  });

  const objectivesQuery = useQuery({
    queryKey: ['quality-objectives', year],
    queryFn: () => api.listQualityObjectives(year),
  });

  const updateObjectiveMutation = useMutation({
    mutationFn: ({
      id,
      name,
      target_value,
      operator,
    }: {
      id: string;
      name: string;
      target_value: number;
      operator: QualityObjectiveOperator;
    }) => api.updateQualityObjective(id, { name, target_value, operator }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['kpis-summary', year] });
      queryClient.invalidateQueries({ queryKey: ['quality-objectives', year] });
      setEditingObjective(null);
    },
  });

  const createCapaMutation = useMutation({
    mutationFn: () =>
      api.createCapa({
        origin: 'survey',
        clause: 9,
        description: capaDescription.trim(),
        course_run_id: capaAlert?.course_run_id ?? null,
        due_on: capaDueOn || null,
      }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['kpis-summary', year] });
      queryClient.invalidateQueries({ queryKey: ['capa'] });
      setCapaSuccessMsg(
        `No Conformidad abierta para "${capaAlert?.course_name}". Puedes gestionarla en Mejora.`,
      );
      setCapaAlert(null);
    },
  });

  const openEditObjective = (metricKey: string) => {
    const obj = objectivesQuery.data?.data.find((o) => o.metric_key === metricKey);
    if (!obj) return;
    setEditingObjective(obj);
    setEditName(obj.name);
    setEditTarget(String(obj.target_value));
    setEditOperator(obj.operator);
  };

  const openCapaDialog = (alert: LowScoreAlert) => {
    setCapaAlert(alert);
    setCapaDescription(
      `Baja satisfacción de participantes (${alert.participant_pct.toFixed(1)}%) en curso "${alert.course_name}" (inicio ${alert.starts_on}, ${alert.response_count} respuestas).`,
    );
    const defaultDue = new Date();
    defaultDue.setDate(defaultDue.getDate() + 15);
    setCapaDueOn(defaultDue.toISOString().slice(0, 10));
  };

  const summary = summaryQuery.data;
  const objectives = objectivesQuery.data?.data ?? [];
  const yearOptions = [currentYear - 1, currentYear, currentYear + 1];

  return (
    <Stack spacing={3}>
      <PageHeader
        title="Objetivos e Indicadores de Calidad"
        clauseTag="Cláusulas 6.2 y 9.1"
        subtitle="Seguimiento en vivo de los 5 indicadores canónicos OTEC y activación de mejora continua."
        actions={
          <FormControl size="small" sx={{ minWidth: 112 }}>
            <InputLabel id="kpi-year-label">Año</InputLabel>
            <Select
              labelId="kpi-year-label"
              label="Año"
              value={year}
              onChange={(e) => setYear(Number(e.target.value))}
            >
              {yearOptions.map((y) => (
                <MenuItem key={y} value={y}>
                  {y}
                </MenuItem>
              ))}
            </Select>
          </FormControl>
        }
      />

      {capaSuccessMsg && (
        <Alert severity="success" onClose={() => setCapaSuccessMsg(null)}>
          {capaSuccessMsg}
        </Alert>
      )}

      {summaryQuery.isLoading ? (
        <Stack spacing={2.5}>
          <SectionSkeleton lines={2} />
          <SectionSkeleton lines={3} />
        </Stack>
      ) : summaryQuery.isError ? (
        <Alert severity="error">No se pudieron cargar los indicadores de calidad.</Alert>
      ) : summary ? (
        <>
          {/* 5 KPI Strip — Unified hairline grid */}
          {summary.kpis.length > 0 && (
            <Paper variant="outlined" sx={{ overflow: 'hidden' }}>
              <Box
                sx={{
                  display: 'grid',
                  gridTemplateColumns: {
                    xs: '1fr',
                    sm: 'repeat(2, 1fr)',
                    lg: `repeat(${Math.min(5, summary.kpis.length)}, 1fr)`,
                  },
                  gap: '1px',
                  bgcolor: tokens.colors.border,
                }}
              >
                {summary.kpis.map((kpi) => {
                  const hasEditableObj = objectives.some((o) => o.metric_key === kpi.metric_key);
                  const statusMeta = TRAFFIC_LIGHT_DISPLAY[kpi.status];
                  return (
                    <Box
                      key={kpi.metric_key}
                      sx={{
                        bgcolor: tokens.colors.surface,
                        p: 2.25,
                        display: 'flex',
                        flexDirection: 'column',
                        justifyContent: 'space-between',
                        gap: 1.5,
                      }}
                    >
                      <Stack direction="row" justifyContent="space-between" alignItems="flex-start">
                        <Typography variant="subtitle2" color="text.secondary">
                          {kpi.name}
                        </Typography>
                        {hasEditableObj && (
                          <Tooltip title="Editar meta del objetivo">
                            <IconButton
                              size="small"
                              aria-label={`Editar meta ${kpi.name}`}
                              onClick={() => openEditObjective(kpi.metric_key)}
                              sx={{ mt: -0.5, mr: -0.5 }}
                            >
                              <EditOutlinedIcon fontSize="small" />
                            </IconButton>
                          </Tooltip>
                        )}
                      </Stack>

                      <Typography variant="h3" sx={tabularSx}>
                        {kpi.actual_value != null ? `${kpi.actual_value.toFixed(1)}%` : 'S/D'}
                      </Typography>

                      <Stack direction="row" justifyContent="space-between" alignItems="center">
                        <Typography variant="caption" color="text.secondary" sx={tabularSx}>
                          Meta {kpi.operator === 'gte' ? '≥' : '≤'} {kpi.target_value}%
                        </Typography>
                        <Chip size="small" label={statusMeta.kpiLabel} color={statusMeta.color} />
                      </Stack>
                    </Box>
                  );
                })}
              </Box>
            </Paper>
          )}

          {/* Monthly Trend & Modality Breakdown */}
          <Box
            sx={{
              display: 'grid',
              gridTemplateColumns: { xs: '1fr', md: '2fr 1fr' },
              gap: 2.5,
            }}
          >
            <Paper variant="outlined" sx={{ p: { xs: 2.5, sm: 3 } }}>
              <Typography variant="h6" sx={{ mb: 1.5 }}>
                Tendencia Mensual de Satisfacción Participantes
              </Typography>
              {summary.monthly_trend.length === 0 ? (
                <Typography variant="body2" color="text.secondary">
                  Sin respuestas de encuestas registradas en {year}.
                </Typography>
              ) : (
                <Stack spacing={1.5}>
                  {summary.monthly_trend.map((point) => (
                    <Stack key={point.month} spacing={0.5}>
                      <Stack direction="row" justifyContent="space-between">
                        <Typography variant="body2" fontWeight={500} sx={tabularSx}>
                          {point.month}
                        </Typography>
                        <Typography variant="body2" color="text.secondary" sx={tabularSx}>
                          {point.participant_pct != null
                            ? `${point.participant_pct.toFixed(1)}% (${point.response_count} resp.)`
                            : 'Sin datos'}
                        </Typography>
                      </Stack>
                      <LinearProgress
                        variant="determinate"
                        value={point.participant_pct ?? 0}
                        color={
                          point.participant_pct == null
                            ? 'inherit'
                            : point.participant_pct >= 85
                              ? 'success'
                              : point.participant_pct >= 75
                                ? 'warning'
                                : 'error'
                        }
                      />
                    </Stack>
                  ))}
                </Stack>
              )}
            </Paper>

            <Paper variant="outlined" sx={{ p: { xs: 2.5, sm: 3 } }}>
              <Typography variant="h6" sx={{ mb: 1.5 }}>
                Satisfacción por Modalidad
              </Typography>
              {summary.by_modality.length === 0 ? (
                <Typography variant="body2" color="text.secondary">
                  Sin datos por modalidad en {year}.
                </Typography>
              ) : (
                <Stack spacing={1.5}>
                  {summary.by_modality.map((m) => (
                    <Stack key={m.modality} spacing={0.5}>
                      <Stack direction="row" justifyContent="space-between">
                        <Typography variant="body2" fontWeight={500}>
                          {MODALITY_LABELS[m.modality] ?? m.modality}
                        </Typography>
                        <Typography variant="body2" color="text.secondary" sx={tabularSx}>
                          {m.participant_pct != null
                            ? `${m.participant_pct.toFixed(1)}% (${m.run_count} cursos)`
                            : 'Sin datos'}
                        </Typography>
                      </Stack>
                      <LinearProgress
                        variant="determinate"
                        value={m.participant_pct ?? 0}
                        color={
                          m.participant_pct == null
                            ? 'inherit'
                            : m.participant_pct >= 85
                              ? 'success'
                              : m.participant_pct >= 75
                                ? 'warning'
                                : 'error'
                        }
                      />
                    </Stack>
                  ))}
                </Stack>
              )}
            </Paper>
          </Box>

          {/* Low Score Alerts (< 75%) */}
          <Paper variant="outlined" sx={{ p: { xs: 2.5, sm: 3 } }}>
            <Stack direction="row" spacing={1} alignItems="center" sx={{ mb: 1.5 }}>
              <WarningAmberIcon color="warning" fontSize="small" />
              <Typography variant="h6">
                Alertas de Baja Satisfacción (&lt;75%) ({summary.low_score_alerts.length})
              </Typography>
            </Stack>
            {summary.low_score_alerts.length === 0 ? (
              <Alert severity="success">
                No hay cursos con satisfacción inferior al 75% pendientes de Acción Correctiva.
              </Alert>
            ) : (
              <Stack spacing={1.5}>
                {summary.low_score_alerts.map((alert) => (
                  <Alert
                    key={alert.course_run_id}
                    severity="warning"
                    action={
                      <Button
                        color="inherit"
                        size="small"
                        variant="outlined"
                        sx={{ borderColor: 'currentColor', flexShrink: 0 }}
                        onClick={() => openCapaDialog(alert)}
                      >
                        Abrir No Conformidad
                      </Button>
                    }
                  >
                    <strong>{alert.course_name}</strong> (inicio {alert.starts_on}):{' '}
                    <strong>{alert.participant_pct.toFixed(1)}%</strong> en {alert.response_count}{' '}
                    encuestas.
                  </Alert>
                ))}
              </Stack>
            )}
          </Paper>
        </>
      ) : null}

      {/* Edit Quality Objective Dialog */}
      <Dialog
        open={Boolean(editingObjective)}
        onClose={() => setEditingObjective(null)}
        maxWidth="xs"
        fullWidth
      >
        <DialogTitle>Editar Objetivo de Calidad</DialogTitle>
        <DialogContent dividers>
          <Stack spacing={2} sx={{ mt: 0.5 }}>
            <TextField
              label="Nombre del indicador"
              value={editName}
              onChange={(e) => setEditName(e.target.value)}
              fullWidth
              size="small"
            />
            <FormControl size="small" fullWidth>
              <InputLabel id="edit-op-label">Operador</InputLabel>
              <Select
                labelId="edit-op-label"
                label="Operador"
                value={editOperator}
                onChange={(e) => setEditOperator(e.target.value as QualityObjectiveOperator)}
              >
                <MenuItem value="gte">Mayor o igual que (≥)</MenuItem>
                <MenuItem value="lte">Menor o igual que (≤)</MenuItem>
              </Select>
            </FormControl>
            <TextField
              label="Meta (%)"
              type="number"
              value={editTarget}
              onChange={(e) => setEditTarget(e.target.value)}
              fullWidth
              size="small"
              inputProps={{ min: 0, max: 100, step: 1 }}
            />
            {updateObjectiveMutation.isError && (
              <Alert severity="error">No se pudo actualizar el objetivo de calidad.</Alert>
            )}
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setEditingObjective(null)}>Cancelar</Button>
          <Button
            variant="contained"
            disabled={updateObjectiveMutation.isPending || !editName.trim()}
            onClick={() => {
              if (!editingObjective) return;
              updateObjectiveMutation.mutate({
                id: editingObjective.id,
                name: editName.trim(),
                target_value: Number(editTarget),
                operator: editOperator,
              });
            }}
          >
            Guardar
          </Button>
        </DialogActions>
      </Dialog>

      {/* Quick CAPA Creation Dialog */}
      <Dialog
        open={Boolean(capaAlert)}
        onClose={() => setCapaAlert(null)}
        maxWidth="sm"
        fullWidth
      >
        <DialogTitle>Abrir No Conformidad (Origen: Encuesta)</DialogTitle>
        <DialogContent dividers>
          <Stack spacing={2} sx={{ mt: 0.5 }}>
            <Alert severity="info">
              Se creará una No Conformidad en Cláusula 9 vinculada a la ejecución del curso{' '}
              <strong>{capaAlert?.course_name}</strong>.
            </Alert>
            <TextField
              label="Descripción del hallazgo"
              value={capaDescription}
              onChange={(e) => setCapaDescription(e.target.value)}
              multiline
              rows={3}
              fullWidth
              required
            />
            <TextField
              label="Fecha límite sugerida"
              type="date"
              value={capaDueOn}
              onChange={(e) => setCapaDueOn(e.target.value)}
              InputLabelProps={{ shrink: true }}
              fullWidth
              size="small"
            />
            {createCapaMutation.isError && (
              <Alert severity="error">No se pudo crear la No Conformidad.</Alert>
            )}
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setCapaAlert(null)}>Cancelar</Button>
          <Button
            variant="contained"
            disabled={createCapaMutation.isPending || !capaDescription.trim()}
            onClick={() => createCapaMutation.mutate()}
          >
            Crear No Conformidad
          </Button>
        </DialogActions>
      </Dialog>
    </Stack>
  );
}
