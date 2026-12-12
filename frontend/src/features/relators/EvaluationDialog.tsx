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
  Divider,
  LinearProgress,
  MenuItem,
  Stack,
  TextField,
  Typography,
} from '@mui/material';
import { api } from '@/api/endpoints';
import { ApiError } from '@/api/client';
import type { EvaluationSubjectType } from '@/domain/nch2728';

export interface EvaluationDialogProps {
  open: boolean;
  subjectType: EvaluationSubjectType;
  subjectId: string;
  subjectName: string;
  onClose: () => void;
}

const SCORE_OPTIONS = [
  { value: 5, label: '5 — Sobresaliente' },
  { value: 4, label: '4 — Bueno / Cumple' },
  { value: 3, label: '3 — Aceptable con observaciones' },
  { value: 2, label: '2 — Deficiente' },
  { value: 1, label: '1 — Crítico / No cumple' },
];

function getErrorMessage(err: unknown): string {
  if (err instanceof ApiError) return err.message;
  if (err instanceof Error) return err.message;
  return 'No se pudo registrar la evaluación.';
}

export function EvaluationDialog({
  open,
  subjectType,
  subjectId,
  subjectName,
  onClose,
}: EvaluationDialogProps) {
  const queryClient = useQueryClient();
  const currentYear = new Date().getFullYear();

  const [periodYear, setPeriodYear] = useState(currentYear);
  const [coordinatorScore, setCoordinatorScore] = useState(5);
  const [notes, setNotes] = useState('');

  const relatorEvalsQuery = useQuery({
    queryKey: ['relator-evaluations', subjectId],
    queryFn: () => api.listRelatorEvaluations(subjectId),
    enabled: open && subjectType === 'relator' && Boolean(subjectId),
  });

  const supplierEvalsQuery = useQuery({
    queryKey: ['supplier-evaluations', subjectId],
    queryFn: () => api.listSupplierEvaluations(subjectId),
    enabled: open && subjectType === 'supplier' && Boolean(subjectId),
  });

  const createMutation = useMutation({
    mutationFn: () => {
      const payload = {
        period_year: periodYear,
        coordinator_score: coordinatorScore,
        notes: notes.trim() || null,
        form_json: {},
      };
      return subjectType === 'relator'
        ? api.createRelatorEvaluation(subjectId, payload)
        : api.createSupplierEvaluation(subjectId, payload);
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({
        queryKey: [subjectType === 'relator' ? 'relators' : 'suppliers'],
      });
      void queryClient.invalidateQueries({
        queryKey: [
          subjectType === 'relator' ? 'relator-evaluations' : 'supplier-evaluations',
          subjectId,
        ],
      });
      void queryClient.invalidateQueries({ queryKey: ['readiness'] });
      setNotes('');
      onClose();
    },
  });

  const isLoading =
    subjectType === 'relator' ? relatorEvalsQuery.isLoading : supplierEvalsQuery.isLoading;
  const evaluations =
    subjectType === 'relator'
      ? (relatorEvalsQuery.data?.evaluations ?? [])
      : (supplierEvalsQuery.data?.data ?? []);
  const surveyAvg =
    subjectType === 'relator' ? relatorEvalsQuery.data?.computed_survey_avg : null;

  return (
    <Dialog open={open} onClose={onClose} maxWidth="sm" fullWidth>
      <DialogTitle>
        {subjectType === 'relator'
          ? `Evaluar Desempeño de Relator: ${subjectName}`
          : `Evaluar Proveedor Crítico: ${subjectName}`}
      </DialogTitle>
      <DialogContent dividers>
        <Stack spacing={2.5} mt={0.5}>
          {isLoading && <LinearProgress />}

          {subjectType === 'relator' && (
            <Alert severity="info">
              Promedio en vivo de encuestas de participantes ({currentYear}):{' '}
              <strong>
                {typeof surveyAvg === 'number' ? `${surveyAvg.toFixed(2)} / 5.00` : 'Sin encuestas aún'}
              </strong>
            </Alert>
          )}

          {createMutation.isError && (
            <Alert severity="error">{getErrorMessage(createMutation.error)}</Alert>
          )}

          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
            <TextField
              label="Año de Evaluación"
              type="number"
              value={periodYear}
              onChange={(e) => setPeriodYear(Number(e.target.value) || currentYear)}
              inputProps={{ min: 2020, max: 2100 }}
              fullWidth
            />
            <TextField
              select
              label="Nota Coordinador (1–5)"
              value={coordinatorScore}
              onChange={(e) => setCoordinatorScore(Number(e.target.value))}
              fullWidth
            >
              {SCORE_OPTIONS.map((opt) => (
                <MenuItem key={opt.value} value={opt.value}>
                  {opt.label}
                </MenuItem>
              ))}
            </TextField>
          </Stack>

          <TextField
            label="Observaciones / Plan de Mejora"
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            multiline
            minRows={3}
            placeholder="Puntualidad, dominio técnico, entrega de respaldos, cumplimiento de plazos..."
            fullWidth
          />

          {evaluations.length > 0 && (
            <Box>
              <Divider sx={{ mb: 1.5 }} />
              <Typography variant="subtitle2" gutterBottom>
                Historial de Evaluaciones ({evaluations.length})
              </Typography>
              <Stack spacing={1}>
                {evaluations.slice(0, 5).map((ev) => (
                  <Stack
                    key={ev.id}
                    direction="row"
                    justifyContent="space-between"
                    alignItems="center"
                    sx={{ p: 1, border: '1px solid', borderColor: 'divider', borderRadius: 1 }}
                  >
                    <Box>
                      <Typography variant="body2" fontWeight={600}>
                        Periodo {ev.period_year}
                      </Typography>
                      {ev.notes && (
                        <Typography variant="caption" color="text.secondary">
                          {ev.notes}
                        </Typography>
                      )}
                    </Box>
                    <Chip size="small" color="primary" label={`Nota ${ev.coordinator_score}/5`} />
                  </Stack>
                ))}
              </Stack>
            </Box>
          )}
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={createMutation.isPending}>
          Cancelar
        </Button>
        <Button
          variant="contained"
          disabled={createMutation.isPending}
          onClick={() => createMutation.mutate()}
        >
          {createMutation.isPending ? 'Guardando…' : 'Registrar Evaluación'}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
