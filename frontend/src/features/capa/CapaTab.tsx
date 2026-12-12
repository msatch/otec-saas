import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Alert,
  Box,
  Button,
  Checkbox,
  Chip,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Divider,
  Drawer,
  FormControl,
  FormControlLabel,
  IconButton,
  InputLabel,
  MenuItem,
  Paper,
  Select,
  Stack,
  Step,
  StepLabel,
  Stepper,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  TextField,
  Typography,
} from '@mui/material';
import AddIcon from '@mui/icons-material/Add';
import DeleteOutlineIcon from '@mui/icons-material/DeleteOutline';
import CloseIcon from '@mui/icons-material/Close';
import AssignmentTurnedInOutlinedIcon from '@mui/icons-material/AssignmentTurnedInOutlined';
import { api } from '@/api/endpoints';
import {
  CLAUSE_LABELS,
  type CapaActionItem,
  type CapaOrigin,
  type CapaStatus,
  type ClauseNumber,
  type NonConformity,
} from '@/domain/nch2728';
import { CAPA_ORIGIN_DISPLAY, CAPA_STATUS_DISPLAY } from '@/domain/statusLabels';
import { TableEmptyRow } from '@/components/ui/EmptyState';
import { TableSkeleton } from '@/components/ui/LoadingSkeleton';
import { tabularSx, tokens } from '@/theme/tokens';

const STEP_INDEX: Record<CapaStatus, number> = {
  open: 0,
  in_progress: 1,
  pending_efficacy: 2,
  closed: 3,
};

const CLAUSES: ClauseNumber[] = [4, 5, 6, 7, 8, 9, 10];

function dateOffsetDays(days: number): string {
  const d = new Date();
  d.setDate(d.getDate() + days);
  return d.toISOString().slice(0, 10);
}

export function CapaTab() {
  const queryClient = useQueryClient();

  // Filters
  const [filterStatus, setFilterStatus] = useState<string>('');
  const [filterOrigin, setFilterOrigin] = useState<string>('');
  const [filterClause, setFilterClause] = useState<string>('');

  // Create CAPA dialog
  const [createOpen, setCreateOpen] = useState(false);
  const [newOrigin, setNewOrigin] = useState<CapaOrigin>('other');
  const [newClause, setNewClause] = useState<ClauseNumber>(10);
  const [newDescription, setNewDescription] = useState('');
  const [newDueOn, setNewDueOn] = useState(dateOffsetDays(15));

  // Detail 4-step Drawer
  const [selectedCapa, setSelectedCapa] = useState<NonConformity | null>(null);
  const [whys, setWhys] = useState<string[]>(['']);
  const [ownerName, setOwnerName] = useState('');
  const [actions, setActions] = useState<CapaActionItem[]>([]);
  const [efficacyDate, setEfficacyDate] = useState(dateOffsetDays(30));
  const [efficacyResult, setEfficacyResult] = useState('');
  const [drawerError, setDrawerError] = useState<string | null>(null);

  const capaQuery = useQuery({
    queryKey: ['capa', filterStatus, filterOrigin, filterClause],
    queryFn: () =>
      api.listCapa({
        status: filterStatus || undefined,
        origin: filterOrigin || undefined,
        clause: filterClause ? (Number(filterClause) as ClauseNumber) : undefined,
      }),
  });

  const createMutation = useMutation({
    mutationFn: () =>
      api.createCapa({
        origin: newOrigin,
        clause: newClause,
        description: newDescription.trim(),
        due_on: newDueOn || null,
      }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['capa'] });
      queryClient.invalidateQueries({ queryKey: ['readiness'] });
      setCreateOpen(false);
      setNewDescription('');
    },
  });

  const updateMutation = useMutation({
    mutationFn: ({ id, payload }: { id: string; payload: Parameters<typeof api.updateCapa>[1] }) =>
      api.updateCapa(id, payload),
    onSuccess: (updated) => {
      queryClient.invalidateQueries({ queryKey: ['capa'] });
      queryClient.invalidateQueries({ queryKey: ['readiness'] });
      openDrawer(updated);
      setDrawerError(null);
    },
    onError: (err: Error) => {
      setDrawerError(err.message || 'No se pudo actualizar la Acción Correctiva.');
    },
  });

  const verifyMutation = useMutation({
    mutationFn: ({ id, result }: { id: string; result: string }) =>
      api.verifyCapaEfficacy(id, { efficacy_result: result }),
    onSuccess: (updated) => {
      queryClient.invalidateQueries({ queryKey: ['capa'] });
      queryClient.invalidateQueries({ queryKey: ['readiness'] });
      openDrawer(updated);
      setDrawerError(null);
    },
    onError: (err: Error) => {
      setDrawerError(err.message || 'No se pudo registrar la Verificación de Eficacia.');
    },
  });

  const openDrawer = (capa: NonConformity) => {
    setSelectedCapa(capa);
    setWhys(capa.root_cause_5_whys.length > 0 ? capa.root_cause_5_whys : ['']);
    setOwnerName(capa.owner_name ?? '');
    setActions(
      capa.action_plan_json.length > 0
        ? capa.action_plan_json
        : [{ action: '', owner: '', due_date: dateOffsetDays(14), completed: false }],
    );
    setEfficacyDate(capa.efficacy_check_due_at?.slice(0, 10) || dateOffsetDays(30));
    setEfficacyResult(capa.efficacy_result ?? '');
    setDrawerError(null);
  };

  const handleSaveStep2 = () => {
    if (!selectedCapa) return;
    const cleanWhys = whys.map((w) => w.trim()).filter(Boolean);
    const cleanActions = actions.filter((a) => a.action.trim().length > 0);
    if (cleanWhys.length === 0 || cleanActions.length === 0 || !ownerName.trim()) {
      setDrawerError('Completa al menos 1 Porqué, un responsable y una acción del plan.');
      return;
    }
    updateMutation.mutate({
      id: selectedCapa.id,
      payload: {
        status: 'in_progress',
        root_cause_5_whys: cleanWhys,
        action_plan_json: cleanActions,
        owner_name: ownerName.trim(),
      },
    });
  };

  const handleAdvanceToEfficacy = () => {
    if (!selectedCapa) return;
    const minDate = dateOffsetDays(30);
    const maxDate = dateOffsetDays(60);
    if (efficacyDate < minDate || efficacyDate > maxDate) {
      setDrawerError(
        `La fecha de Verificación de Eficacia debe estar entre ${minDate} y ${maxDate} (30 a 60 días).`,
      );
      return;
    }
    updateMutation.mutate({
      id: selectedCapa.id,
      payload: {
        status: 'pending_efficacy',
        root_cause_5_whys: whys.map((w) => w.trim()).filter(Boolean),
        action_plan_json: actions.filter((a) => a.action.trim().length > 0),
        owner_name: ownerName.trim() || undefined,
        efficacy_check_due_at: efficacyDate,
      },
    });
  };

  const handleVerifyEfficacy = () => {
    if (!selectedCapa || !efficacyResult.trim()) {
      setDrawerError('Ingresa el resultado de la Verificación de Eficacia para cerrar.');
      return;
    }
    verifyMutation.mutate({ id: selectedCapa.id, result: efficacyResult.trim() });
  };

  const items = capaQuery.data?.data ?? [];

  return (
    <Stack spacing={2.5}>
      {/* Filters & Action */}
      <Stack
        direction={{ xs: 'column', sm: 'row' }}
        justifyContent="space-between"
        alignItems={{ xs: 'stretch', sm: 'center' }}
        spacing={2}
      >
        <Stack direction="row" spacing={1.5} flexWrap="wrap" useFlexGap>
          <FormControl size="small" sx={{ minWidth: 168 }}>
            <InputLabel id="capa-status-filter">Estado</InputLabel>
            <Select
              labelId="capa-status-filter"
              label="Estado"
              value={filterStatus}
              onChange={(e) => setFilterStatus(e.target.value)}
            >
              <MenuItem value="">Todos</MenuItem>
              {(Object.keys(CAPA_STATUS_DISPLAY) as CapaStatus[]).map((s) => (
                <MenuItem key={s} value={s}>
                  {CAPA_STATUS_DISPLAY[s].label}
                </MenuItem>
              ))}
            </Select>
          </FormControl>

          <FormControl size="small" sx={{ minWidth: 152 }}>
            <InputLabel id="capa-origin-filter">Origen</InputLabel>
            <Select
              labelId="capa-origin-filter"
              label="Origen"
              value={filterOrigin}
              onChange={(e) => setFilterOrigin(e.target.value)}
            >
              <MenuItem value="">Todos</MenuItem>
              {(Object.keys(CAPA_ORIGIN_DISPLAY) as CapaOrigin[]).map((o) => (
                <MenuItem key={o} value={o}>
                  {CAPA_ORIGIN_DISPLAY[o]}
                </MenuItem>
              ))}
            </Select>
          </FormControl>

          <FormControl size="small" sx={{ minWidth: 148 }}>
            <InputLabel id="capa-clause-filter">Cláusula</InputLabel>
            <Select
              labelId="capa-clause-filter"
              label="Cláusula"
              value={filterClause}
              onChange={(e) => setFilterClause(e.target.value)}
            >
              <MenuItem value="">Todas</MenuItem>
              {CLAUSES.map((c) => (
                <MenuItem key={c} value={String(c)}>
                  Cl. {c} — {CLAUSE_LABELS[c]}
                </MenuItem>
              ))}
            </Select>
          </FormControl>
        </Stack>

        <Button
          variant="contained"
          size="small"
          startIcon={<AddIcon />}
          onClick={() => setCreateOpen(true)}
        >
          Nueva No Conformidad
        </Button>
      </Stack>

      {/* Table */}
      {capaQuery.isLoading ? (
        <TableSkeleton rows={4} />
      ) : capaQuery.isError ? (
        <Alert severity="error">No se pudieron cargar las No Conformidades.</Alert>
      ) : (
        <TableContainer component={Paper} variant="outlined">
          <Table size="small">
            <TableHead>
              <TableRow>
                <TableCell>Cláusula</TableCell>
                <TableCell>Origen</TableCell>
                <TableCell>Hallazgo</TableCell>
                <TableCell>Responsable</TableCell>
                <TableCell>Vencimiento</TableCell>
                <TableCell>Estado</TableCell>
                <TableCell align="right">Gestión</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {items.length === 0 ? (
                <TableEmptyRow
                  colSpan={7}
                  icon={<AssignmentTurnedInOutlinedIcon fontSize="small" />}
                  title="No hay No Conformidades registradas con los filtros actuales"
                  description="Cuando ingrese un reclamo, una encuesta <75% o un hallazgo de auditoría, gestiónalo aquí con análisis de 5 Porqués y Verificación de Eficacia."
                />
              ) : (
                items.map((nc) => {
                  const statusMeta = CAPA_STATUS_DISPLAY[nc.status];
                  return (
                    <TableRow key={nc.id} hover>
                      <TableCell>
                        <Chip size="small" variant="outlined" label={`Cl. ${nc.clause}`} />
                      </TableCell>
                      <TableCell>{CAPA_ORIGIN_DISPLAY[nc.origin]}</TableCell>
                      <TableCell sx={{ maxWidth: 340 }}>
                        <Typography variant="body2" noWrap title={nc.description}>
                          {nc.description}
                        </Typography>
                      </TableCell>
                      <TableCell>{nc.owner_name ?? '—'}</TableCell>
                      <TableCell sx={tabularSx}>{nc.due_on ?? '—'}</TableCell>
                      <TableCell>
                        <Chip size="small" label={statusMeta.label} color={statusMeta.color} />
                      </TableCell>
                      <TableCell align="right">
                        <Button size="small" variant="outlined" onClick={() => openDrawer(nc)}>
                          Gestionar CAPA
                        </Button>
                      </TableCell>
                    </TableRow>
                  );
                })
              )}
            </TableBody>
          </Table>
        </TableContainer>
      )}

      {/* Create CAPA Dialog */}
      <Dialog open={createOpen} onClose={() => setCreateOpen(false)} maxWidth="sm" fullWidth>
        <DialogTitle>Registrar No Conformidad (Hallazgo)</DialogTitle>
        <DialogContent dividers>
          <Stack spacing={2} sx={{ mt: 0.5 }}>
            <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
              <FormControl size="small" fullWidth>
                <InputLabel id="new-capa-origin">Origen</InputLabel>
                <Select
                  labelId="new-capa-origin"
                  label="Origen"
                  value={newOrigin}
                  onChange={(e) => setNewOrigin(e.target.value as CapaOrigin)}
                >
                  {(Object.keys(CAPA_ORIGIN_DISPLAY) as CapaOrigin[]).map((o) => (
                    <MenuItem key={o} value={o}>
                      {CAPA_ORIGIN_DISPLAY[o]}
                    </MenuItem>
                  ))}
                </Select>
              </FormControl>
              <FormControl size="small" fullWidth>
                <InputLabel id="new-capa-clause">Cláusula NCh 2728</InputLabel>
                <Select
                  labelId="new-capa-clause"
                  label="Cláusula NCh 2728"
                  value={newClause}
                  onChange={(e) => setNewClause(Number(e.target.value) as ClauseNumber)}
                >
                  {CLAUSES.map((c) => (
                    <MenuItem key={c} value={c}>
                      Cl. {c} — {CLAUSE_LABELS[c]}
                    </MenuItem>
                  ))}
                </Select>
              </FormControl>
            </Stack>

            <TextField
              label="Descripción del hallazgo"
              value={newDescription}
              onChange={(e) => setNewDescription(e.target.value)}
              multiline
              rows={3}
              fullWidth
              required
            />

            <TextField
              label="Fecha límite"
              type="date"
              value={newDueOn}
              onChange={(e) => setNewDueOn(e.target.value)}
              InputLabelProps={{ shrink: true }}
              size="small"
              fullWidth
            />

            {createMutation.isError && (
              <Alert severity="error">No se pudo registrar la No Conformidad.</Alert>
            )}
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setCreateOpen(false)}>Cancelar</Button>
          <Button
            variant="contained"
            disabled={createMutation.isPending || !newDescription.trim()}
            onClick={() => createMutation.mutate()}
          >
            Registrar
          </Button>
        </DialogActions>
      </Dialog>

      {/* 4-Step CAPA Workflow Drawer (no nested Paper inside Drawer) */}
      <Drawer
        anchor="right"
        open={Boolean(selectedCapa)}
        onClose={() => setSelectedCapa(null)}
        PaperProps={{ sx: { width: { xs: '100%', sm: 580 }, p: 3 } }}
      >
        {selectedCapa && (
          <Stack spacing={2.5}>
            <Stack direction="row" justifyContent="space-between" alignItems="center">
              <Box>
                <Typography variant="h6">Acción Correctiva (CAPA)</Typography>
                <Typography variant="caption" color="text.secondary">
                  Cláusula {selectedCapa.clause} ({CLAUSE_LABELS[selectedCapa.clause]}) ·{' '}
                  {CAPA_ORIGIN_DISPLAY[selectedCapa.origin]}
                </Typography>
              </Box>
              <IconButton onClick={() => setSelectedCapa(null)} aria-label="Cerrar panel">
                <CloseIcon />
              </IconButton>
            </Stack>

            <Stepper activeStep={STEP_INDEX[selectedCapa.status]} alternativeLabel>
              <Step>
                <StepLabel>Hallazgo</StepLabel>
              </Step>
              <Step>
                <StepLabel>5 Porqués y Plan</StepLabel>
              </Step>
              <Step>
                <StepLabel>Eficacia (30–60d)</StepLabel>
              </Step>
              <Step>
                <StepLabel>Cerrada</StepLabel>
              </Step>
            </Stepper>

            {drawerError && <Alert severity="error">{drawerError}</Alert>}

            <Box
              sx={{
                p: 2,
                bgcolor: tokens.colors.canvas,
                border: `1px solid ${tokens.colors.border}`,
                borderRadius: `${tokens.radii.sm}px`,
              }}
            >
              <Typography variant="subtitle2" color="text.secondary">
                Paso 1 — Hallazgo
              </Typography>
              <Typography variant="body2" sx={{ mt: 0.5 }}>
                {selectedCapa.description}
              </Typography>
              {selectedCapa.complainant_contact && (
                <Typography variant="caption" color="text.secondary" display="block" sx={{ mt: 1 }}>
                  Contacto reclamante: {selectedCapa.complainant_contact}
                </Typography>
              )}
            </Box>

            <Divider />

            {/* Step 2: 5 Porqués & Action Plan */}
            <Stack spacing={1.5}>
              <Typography variant="subtitle1">
                Paso 2 — Análisis de Causa Raíz (5 Porqués) y Plan de Acción
              </Typography>

              <TextField
                label="Responsable de la Acción Correctiva"
                size="small"
                value={ownerName}
                onChange={(e) => setOwnerName(e.target.value)}
                disabled={selectedCapa.status === 'closed'}
                fullWidth
              />

              {whys.map((w, idx) => (
                <Stack key={idx} direction="row" spacing={1} alignItems="center">
                  <TextField
                    label={`Porqué #${idx + 1}`}
                    size="small"
                    value={w}
                    onChange={(e) => {
                      const next = [...whys];
                      next[idx] = e.target.value;
                      setWhys(next);
                    }}
                    disabled={selectedCapa.status === 'closed'}
                    fullWidth
                  />
                  {whys.length > 1 && selectedCapa.status !== 'closed' && (
                    <IconButton
                      size="small"
                      aria-label={`Eliminar porqué #${idx + 1}`}
                      onClick={() => setWhys(whys.filter((_, i) => i !== idx))}
                    >
                      <DeleteOutlineIcon fontSize="small" />
                    </IconButton>
                  )}
                </Stack>
              ))}
              {whys.length < 5 && selectedCapa.status !== 'closed' && (
                <Button
                  size="small"
                  variant="text"
                  startIcon={<AddIcon />}
                  onClick={() => setWhys([...whys, ''])}
                  sx={{ alignSelf: 'flex-start' }}
                >
                  Agregar Porqué ({whys.length}/5)
                </Button>
              )}

              <Typography variant="subtitle2" sx={{ pt: 1 }}>
                Plan de Acción
              </Typography>
              {actions.map((act, idx) => (
                <Box
                  key={idx}
                  sx={{
                    p: 1.5,
                    bgcolor: tokens.colors.canvas,
                    border: `1px solid ${tokens.colors.border}`,
                    borderRadius: `${tokens.radii.sm}px`,
                  }}
                >
                  <Stack spacing={1.25}>
                    <TextField
                      label="Acción correctiva"
                      size="small"
                      value={act.action}
                      onChange={(e) => {
                        const next = [...actions];
                        next[idx] = { ...next[idx], action: e.target.value };
                        setActions(next);
                      }}
                      disabled={selectedCapa.status === 'closed'}
                      fullWidth
                    />
                    <Stack direction="row" spacing={1}>
                      <TextField
                        label="Responsable"
                        size="small"
                        value={act.owner}
                        onChange={(e) => {
                          const next = [...actions];
                          next[idx] = { ...next[idx], owner: e.target.value };
                          setActions(next);
                        }}
                        disabled={selectedCapa.status === 'closed'}
                        fullWidth
                      />
                      <TextField
                        label="Fecha"
                        type="date"
                        size="small"
                        value={act.due_date}
                        onChange={(e) => {
                          const next = [...actions];
                          next[idx] = { ...next[idx], due_date: e.target.value };
                          setActions(next);
                        }}
                        InputLabelProps={{ shrink: true }}
                        disabled={selectedCapa.status === 'closed'}
                        sx={{ minWidth: 150 }}
                      />
                    </Stack>
                    <Stack direction="row" justifyContent="space-between" alignItems="center">
                      <FormControlLabel
                        control={
                          <Checkbox
                            size="small"
                            checked={act.completed}
                            onChange={(e) => {
                              const next = [...actions];
                              next[idx] = { ...next[idx], completed: e.target.checked };
                              setActions(next);
                            }}
                            disabled={selectedCapa.status === 'closed'}
                          />
                        }
                        label="Implementada"
                      />
                      {actions.length > 1 && selectedCapa.status !== 'closed' && (
                        <IconButton
                          size="small"
                          aria-label="Eliminar acción"
                          onClick={() => setActions(actions.filter((_, i) => i !== idx))}
                        >
                          <DeleteOutlineIcon fontSize="small" />
                        </IconButton>
                      )}
                    </Stack>
                  </Stack>
                </Box>
              ))}
              {selectedCapa.status !== 'closed' && (
                <Button
                  size="small"
                  variant="text"
                  startIcon={<AddIcon />}
                  onClick={() =>
                    setActions([
                      ...actions,
                      {
                        action: '',
                        owner: ownerName,
                        due_date: dateOffsetDays(14),
                        completed: false,
                      },
                    ])
                  }
                  sx={{ alignSelf: 'flex-start' }}
                >
                  Agregar acción
                </Button>
              )}

              {(selectedCapa.status === 'open' || selectedCapa.status === 'in_progress') && (
                <Button
                  variant="outlined"
                  disabled={updateMutation.isPending}
                  onClick={handleSaveStep2}
                >
                  Guardar Causa Raíz y Plan (En Curso)
                </Button>
              )}
            </Stack>

            <Divider />

            {/* Step 3: Schedule Efficacy Check (30–60d) */}
            {selectedCapa.status !== 'closed' && (
              <Stack spacing={1.5}>
                <Typography variant="subtitle1">
                  Paso 3 — Programar Verificación de Eficacia (30 a 60 días)
                </Typography>
                <TextField
                  label="Fecha de Verificación de Eficacia"
                  type="date"
                  size="small"
                  value={efficacyDate}
                  onChange={(e) => setEfficacyDate(e.target.value)}
                  InputLabelProps={{ shrink: true }}
                  inputProps={{ min: dateOffsetDays(30), max: dateOffsetDays(60) }}
                  helperText={`Ventana normativa: entre ${dateOffsetDays(30)} y ${dateOffsetDays(60)}.`}
                />
                {selectedCapa.status !== 'pending_efficacy' && (
                  <Button
                    variant="contained"
                    color="info"
                    disabled={updateMutation.isPending}
                    onClick={handleAdvanceToEfficacy}
                  >
                    Pasar a Esperando Verificación de Eficacia
                  </Button>
                )}
              </Stack>
            )}

            {/* Step 4: Verify Efficacy & Close */}
            {(selectedCapa.status === 'pending_efficacy' || selectedCapa.status === 'closed') && (
              <>
                <Divider />
                <Stack spacing={1.5}>
                  <Typography variant="subtitle1">Paso 4 — Verificación de Eficacia</Typography>
                  <TextField
                    label="Resultado y evidencia de eficacia"
                    multiline
                    rows={3}
                    value={efficacyResult}
                    onChange={(e) => setEfficacyResult(e.target.value)}
                    disabled={selectedCapa.status === 'closed'}
                    fullWidth
                  />
                  {selectedCapa.status === 'pending_efficacy' ? (
                    <Button
                      variant="contained"
                      color="success"
                      disabled={verifyMutation.isPending || !efficacyResult.trim()}
                      onClick={handleVerifyEfficacy}
                    >
                      Verificar Eficacia y Cerrar CAPA
                    </Button>
                  ) : (
                    <Alert severity="success">
                      Eficacia verificada y CAPA cerrada el{' '}
                      {selectedCapa.efficacy_verified_at
                        ? new Date(selectedCapa.efficacy_verified_at).toLocaleDateString('es-CL')
                        : '—'}
                      .
                    </Alert>
                  )}
                </Stack>
              </>
            )}
          </Stack>
        )}
      </Drawer>
    </Stack>
  );
}
