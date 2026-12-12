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
  FormControl,
  InputLabel,
  MenuItem,
  Paper,
  Select,
  Stack,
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
import PrintOutlinedIcon from '@mui/icons-material/PrintOutlined';
import SaveOutlinedIcon from '@mui/icons-material/SaveOutlined';
import UpgradeIcon from '@mui/icons-material/Upgrade';
import FactCheckOutlinedIcon from '@mui/icons-material/FactCheckOutlined';
import { api } from '@/api/endpoints';
import {
  CLAUSE_LABELS,
  type InternalAudit,
  type InternalAuditFinding,
  type InternalAuditFindingStatus,
} from '@/domain/nch2728';
import {
  FINDING_STATUS_DISPLAY,
  INTERNAL_AUDIT_STATUS_DISPLAY,
} from '@/domain/statusLabels';
import { EmptyState } from '@/components/ui/EmptyState';
import { TableSkeleton } from '@/components/ui/LoadingSkeleton';
import { tabularSx } from '@/theme/tokens';

export function InternalAuditTab() {
  const currentYear = new Date().getFullYear();
  const queryClient = useQueryClient();

  const [selectedAuditId, setSelectedAuditId] = useState<string>('');
  const [draftFindings, setDraftFindings] = useState<InternalAuditFinding[] | null>(null);
  const [feedbackMsg, setFeedbackMsg] = useState<string | null>(null);

  // Create audit dialog
  const [createOpen, setCreateOpen] = useState(false);
  const [newYear, setNewYear] = useState<number>(currentYear);
  const [newAuditor, setNewAuditor] = useState('');
  const [newPerformedOn, setNewPerformedOn] = useState(new Date().toISOString().slice(0, 10));

  const auditsQuery = useQuery({
    queryKey: ['internal-audits'],
    queryFn: () => api.listInternalAudits(),
  });

  const audits = auditsQuery.data?.data ?? [];
  const activeAudit: InternalAudit | undefined =
    audits.find((a) => a.id === selectedAuditId) ?? audits[0];

  const findings: InternalAuditFinding[] = draftFindings ?? activeAudit?.findings ?? [];

  const createMutation = useMutation({
    mutationFn: () =>
      api.createInternalAudit({
        year: newYear,
        auditor_name: newAuditor.trim() || null,
        performed_on: newPerformedOn || null,
      }),
    onSuccess: (created) => {
      queryClient.invalidateQueries({ queryKey: ['internal-audits'] });
      queryClient.invalidateQueries({ queryKey: ['readiness'] });
      setSelectedAuditId(created.id);
      setDraftFindings(null);
      setCreateOpen(false);
      setNewAuditor('');
    },
  });

  const saveMutation = useMutation({
    mutationFn: ({
      id,
      status,
      updatedFindings,
    }: {
      id: string;
      status?: 'planned' | 'in_progress' | 'completed';
      updatedFindings: InternalAuditFinding[];
    }) => api.updateInternalAudit(id, { status, findings: updatedFindings }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['internal-audits'] });
      queryClient.invalidateQueries({ queryKey: ['readiness'] });
      setDraftFindings(null);
      setFeedbackMsg('Hallazgos de Auditoría Interna guardados correctamente.');
    },
  });

  const promoteMutation = useMutation({
    mutationFn: ({ auditId, findingId }: { auditId: string; findingId: string }) =>
      api.promoteFindingToCapa(auditId, findingId),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['internal-audits'] });
      queryClient.invalidateQueries({ queryKey: ['capa'] });
      queryClient.invalidateQueries({ queryKey: ['readiness'] });
      setDraftFindings(null);
      setFeedbackMsg('Hallazgo promovido a No Conformidad (CAPA) correctamente.');
    },
  });

  const handleFindingChange = (
    findingId: string,
    patch: Partial<Pick<InternalAuditFinding, 'status' | 'notes'>>,
  ) => {
    const base = draftFindings ?? activeAudit?.findings ?? [];
    setDraftFindings(base.map((f) => (f.id === findingId ? { ...f, ...patch } : f)));
  };

  return (
    <Stack spacing={2.5}>
      <Stack
        direction={{ xs: 'column', sm: 'row' }}
        justifyContent="space-between"
        alignItems={{ xs: 'stretch', sm: 'center' }}
        spacing={2}
        className="no-print"
      >
        <Stack direction="row" spacing={1.5} alignItems="center" flexWrap="wrap" useFlexGap>
          {audits.length > 0 && (
            <FormControl size="small" sx={{ minWidth: 260 }}>
              <InputLabel id="audit-select-label">Auditoría Interna</InputLabel>
              <Select
                labelId="audit-select-label"
                label="Auditoría Interna"
                value={activeAudit?.id ?? ''}
                onChange={(e) => {
                  setSelectedAuditId(e.target.value);
                  setDraftFindings(null);
                }}
              >
                {audits.map((a) => {
                  const stLabel =
                    INTERNAL_AUDIT_STATUS_DISPLAY[a.status]?.label ?? a.status;
                  return (
                    <MenuItem key={a.id} value={a.id}>
                      Año {a.year} — {a.auditor_name || 'Sin auditor'} ({stLabel})
                    </MenuItem>
                  );
                })}
              </Select>
            </FormControl>
          )}
          {activeAudit && (
            <Chip
              size="small"
              label={INTERNAL_AUDIT_STATUS_DISPLAY[activeAudit.status].label}
              color={INTERNAL_AUDIT_STATUS_DISPLAY[activeAudit.status].color}
            />
          )}
        </Stack>

        <Stack direction="row" spacing={1}>
          {activeAudit && (
            <Button
              variant="outlined"
              size="small"
              startIcon={<PrintOutlinedIcon />}
              onClick={() => window.print()}
            >
              Imprimir Informe
            </Button>
          )}
          <Button
            variant="contained"
            size="small"
            startIcon={<AddIcon />}
            onClick={() => setCreateOpen(true)}
          >
            Nueva Auditoría Interna
          </Button>
        </Stack>
      </Stack>

      {feedbackMsg && (
        <Alert severity="success" className="no-print" onClose={() => setFeedbackMsg(null)}>
          {feedbackMsg}
        </Alert>
      )}

      {auditsQuery.isLoading ? (
        <TableSkeleton rows={4} />
      ) : auditsQuery.isError ? (
        <Alert severity="error">No se pudieron cargar las Auditorías Internas.</Alert>
      ) : !activeAudit ? (
        <Paper variant="outlined">
          <EmptyState
            icon={<FactCheckOutlinedIcon fontSize="small" />}
            title="Aún no hay Auditorías Internas creadas"
            description="Usa «Nueva Auditoría Interna» para cargar la lista de verificación NCh 2728:2015 (Cláusulas 4 a 10) y promover hallazgos a CAPA."
          />
        </Paper>
      ) : (
        <Paper variant="outlined" sx={{ overflow: 'hidden' }}>
          <Box
            sx={{
              px: { xs: 2.5, sm: 3 },
              py: 2,
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              flexWrap: 'wrap',
              gap: 1.5,
            }}
          >
            <Box>
              <Typography variant="h6">
                Informe de Auditoría Interna {activeAudit.year}
              </Typography>
              <Typography variant="body2" color="text.secondary" sx={tabularSx}>
                Auditor: {activeAudit.auditor_name || 'No asignado'} · Fecha:{' '}
                {activeAudit.performed_on || activeAudit.scheduled_on || 'Por definir'}
              </Typography>
            </Box>
            <Stack direction="row" spacing={1} className="no-print">
              <Button
                size="small"
                variant="outlined"
                startIcon={<SaveOutlinedIcon />}
                disabled={saveMutation.isPending}
                onClick={() =>
                  saveMutation.mutate({
                    id: activeAudit.id,
                    status: activeAudit.status === 'planned' ? 'in_progress' : activeAudit.status,
                    updatedFindings: findings,
                  })
                }
              >
                Guardar Avance
              </Button>
              {activeAudit.status !== 'completed' && (
                <Button
                  size="small"
                  variant="contained"
                  color="success"
                  disabled={saveMutation.isPending}
                  onClick={() =>
                    saveMutation.mutate({
                      id: activeAudit.id,
                      status: 'completed',
                      updatedFindings: findings,
                    })
                  }
                >
                  Marcar Completada
                </Button>
              )}
            </Stack>
          </Box>

          <Divider />

          <TableContainer>
            <Table size="small">
              <TableHead>
                <TableRow>
                  <TableCell>Cláusula</TableCell>
                  <TableCell>Requisito NCh 2728</TableCell>
                  <TableCell sx={{ minWidth: 190 }}>Resultado</TableCell>
                  <TableCell sx={{ minWidth: 240 }}>Notas / Evidencia</TableCell>
                  <TableCell align="right" className="no-print">
                    CAPA
                  </TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {findings.map((f) => {
                  const isNc = f.status === 'nc_menor' || f.status === 'nc_mayor';
                  return (
                    <TableRow key={f.id}>
                      <TableCell>
                        <Typography variant="body2" fontWeight={600}>
                          Cl. {f.clause}
                        </Typography>
                        <Typography variant="caption" color="text.secondary">
                          {CLAUSE_LABELS[f.clause]}
                        </Typography>
                      </TableCell>
                      <TableCell>{f.requirement}</TableCell>
                      <TableCell>
                        <Select
                          size="small"
                          fullWidth
                          inputProps={{ 'aria-label': `Resultado Cláusula ${f.clause}` }}
                          value={f.status}
                          onChange={(e) =>
                            handleFindingChange(f.id, {
                              status: e.target.value as InternalAuditFindingStatus,
                            })
                          }
                        >
                          {(
                            Object.keys(FINDING_STATUS_DISPLAY) as InternalAuditFindingStatus[]
                          ).map((st) => (
                            <MenuItem key={st} value={st}>
                              {FINDING_STATUS_DISPLAY[st].label}
                            </MenuItem>
                          ))}
                        </Select>
                      </TableCell>
                      <TableCell>
                        <TextField
                          size="small"
                          fullWidth
                          placeholder="Notas o evidencia verificada…"
                          inputProps={{ 'aria-label': `Notas Cláusula ${f.clause}` }}
                          value={f.notes}
                          onChange={(e) => handleFindingChange(f.id, { notes: e.target.value })}
                        />
                      </TableCell>
                      <TableCell align="right" className="no-print">
                        {f.promoted_capa_id ? (
                          <Chip size="small" color="success" label="En CAPA" />
                        ) : isNc ? (
                          <Button
                            size="small"
                            variant="outlined"
                            color="warning"
                            startIcon={<UpgradeIcon />}
                            disabled={promoteMutation.isPending}
                            onClick={() =>
                              promoteMutation.mutate({
                                auditId: activeAudit.id,
                                findingId: f.id,
                              })
                            }
                          >
                            Promover a CAPA
                          </Button>
                        ) : (
                          '—'
                        )}
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </TableContainer>
        </Paper>
      )}

      {/* Create Internal Audit Dialog */}
      <Dialog open={createOpen} onClose={() => setCreateOpen(false)} maxWidth="xs" fullWidth>
        <DialogTitle>Nueva Auditoría Interna NCh 2728</DialogTitle>
        <DialogContent dividers>
          <Stack spacing={2} sx={{ mt: 0.5 }}>
            <TextField
              label="Año del ciclo"
              type="number"
              size="small"
              value={newYear}
              onChange={(e) => setNewYear(Number(e.target.value))}
              fullWidth
            />
            <TextField
              label="Nombre del Auditor Interno"
              size="small"
              value={newAuditor}
              onChange={(e) => setNewAuditor(e.target.value)}
              fullWidth
            />
            <TextField
              label="Fecha de auditoría"
              type="date"
              size="small"
              value={newPerformedOn}
              onChange={(e) => setNewPerformedOn(e.target.value)}
              InputLabelProps={{ shrink: true }}
              fullWidth
            />
            {createMutation.isError && (
              <Alert severity="error">No se pudo crear la Auditoría Interna.</Alert>
            )}
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setCreateOpen(false)}>Cancelar</Button>
          <Button
            variant="contained"
            disabled={createMutation.isPending}
            onClick={() => createMutation.mutate()}
          >
            Crear con Checklist Cl. 4–10
          </Button>
        </DialogActions>
      </Dialog>
    </Stack>
  );
}
