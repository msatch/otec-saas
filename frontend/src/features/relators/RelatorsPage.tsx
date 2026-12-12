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
  IconButton,
  LinearProgress,
  Paper,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  TextField,
  Tooltip,
  Typography,
} from '@mui/material';
import AddIcon from '@mui/icons-material/Add';
import EditIcon from '@mui/icons-material/Edit';
import LinkIcon from '@mui/icons-material/Link';
import RateReviewIcon from '@mui/icons-material/RateReview';
import CheckCircleIcon from '@mui/icons-material/CheckCircle';
import CancelOutlinedIcon from '@mui/icons-material/CancelOutlined';
import { api } from '@/api/endpoints';
import { ApiError } from '@/api/client';
import { formatRut, isValidRut } from '@/domain/rut';
import type { Relator, RelatorStatus } from '@/domain/nch2728';
import { EvaluationDialog } from './EvaluationDialog';

const STATUS_META: Record<
  RelatorStatus,
  { label: string; color: 'success' | 'error' | 'warning' }
> = {
  habilitado: { label: 'Habilitado', color: 'success' },
  docs_pendientes: { label: 'Docs Pendientes', color: 'error' },
  evaluacion_vencida: { label: 'Evaluación Vencida', color: 'warning' },
};

function getErrorMessage(err: unknown): string {
  if (err instanceof ApiError) return err.message;
  if (err instanceof Error) return err.message;
  return 'Ocurrió un error al procesar la solicitud.';
}

function formatDate(iso?: string | null): string {
  if (!iso) return 'Sin evaluar';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString('es-CL');
}

function DocIcon({ present, label }: { present: boolean; label: string }) {
  return (
    <Tooltip title={`${label}: ${present ? 'Adjunto' : 'Pendiente'}`}>
      {present ? (
        <CheckCircleIcon color="success" fontSize="small" />
      ) : (
        <CancelOutlinedIcon color="disabled" fontSize="small" />
      )}
    </Tooltip>
  );
}

export function RelatorsPage() {
  const queryClient = useQueryClient();

  const [actionError, setActionError] = useState<string | null>(null);
  const [copiedBanner, setCopiedBanner] = useState<string | null>(null);

  // Create/Edit dialog state
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editing, setEditing] = useState<Relator | null>(null);
  const [fullName, setFullName] = useState('');
  const [rut, setRut] = useState('');
  const [email, setEmail] = useState('');
  const [whatsapp, setWhatsapp] = useState('');
  const [specialtiesText, setSpecialtiesText] = useState('');
  const [formError, setFormError] = useState<string | null>(null);

  // Evaluation dialog state
  const [evalTarget, setEvalTarget] = useState<Relator | null>(null);

  const relatorsQuery = useQuery({
    queryKey: ['relators'],
    queryFn: () => api.listRelators({ limit: 100 }),
  });

  const saveMutation = useMutation({
    mutationFn: () => {
      const specialties = specialtiesText
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      if (editing) {
        return api.updateRelator(editing.id, {
          full_name: fullName.trim(),
          email: email.trim() || null,
          whatsapp_phone: whatsapp.trim() || null,
          specialties,
        });
      }
      return api.createRelator({
        full_name: fullName.trim(),
        rut: formatRut(rut),
        email: email.trim() || null,
        whatsapp_phone: whatsapp.trim() || null,
        specialties,
      });
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['relators'] });
      void queryClient.invalidateQueries({ queryKey: ['readiness'] });
      setDialogOpen(false);
    },
    onError: (err) => setFormError(getErrorMessage(err)),
  });

  const magicLinkMutation = useMutation({
    mutationFn: (relator: Relator) => api.createRelatorUploadLink(relator.id),
    onSuccess: async (res, relator) => {
      setActionError(null);
      const absoluteUrl = res.upload_url.startsWith('http')
        ? res.upload_url
        : `${window.location.origin}${res.upload_url}`;
      try {
        await navigator.clipboard.writeText(absoluteUrl);
        setCopiedBanner(`Enlace mágico copiado para ${relator.full_name}: ${absoluteUrl}`);
      } catch {
        setCopiedBanner(`Enlace mágico generado para ${relator.full_name}: ${absoluteUrl}`);
      }
    },
    onError: (err) => setActionError(getErrorMessage(err)),
  });

  const openCreate = () => {
    setFormError(null);
    setEditing(null);
    setFullName('');
    setRut('');
    setEmail('');
    setWhatsapp('');
    setSpecialtiesText('');
    setDialogOpen(true);
  };

  const openEdit = (r: Relator) => {
    setFormError(null);
    setEditing(r);
    setFullName(r.full_name);
    setRut(r.rut);
    setEmail(r.email ?? '');
    setWhatsapp(r.whatsapp_phone ?? '');
    setSpecialtiesText((r.specialties ?? []).join(', '));
    setDialogOpen(true);
  };

  const handleSave = () => {
    setFormError(null);
    if (!fullName.trim()) {
      setFormError('El nombre completo es obligatorio.');
      return;
    }
    if (!editing && !isValidRut(rut)) {
      setFormError('Ingresa un RUT chileno válido (ej. 12.345.678-5).');
      return;
    }
    saveMutation.mutate();
  };

  const relators = relatorsQuery.data?.data ?? [];

  return (
    <Stack spacing={3}>
      <Stack direction={{ xs: 'column', sm: 'row' }} justifyContent="space-between" spacing={2}>
        <Box>
          <Typography variant="h5" fontWeight={600}>
            Matriz de Competencias de Relatores
          </Typography>
          <Typography variant="body2" color="text.secondary">
            Control de carpeta documental (CV, Títulos, Contrato, REUF) y evaluación anual (NCh
            2728 — Cláusula 7).
          </Typography>
        </Box>
        <Button variant="contained" startIcon={<AddIcon />} onClick={openCreate}>
          Nuevo Relator
        </Button>
      </Stack>

      {actionError && (
        <Alert severity="error" onClose={() => setActionError(null)}>
          {actionError}
        </Alert>
      )}
      {copiedBanner && (
        <Alert severity="success" onClose={() => setCopiedBanner(null)}>
          {copiedBanner}
        </Alert>
      )}

      {relatorsQuery.isLoading && <LinearProgress />}
      {relatorsQuery.isError && (
        <Alert severity="error">
          Error al cargar relatores: {getErrorMessage(relatorsQuery.error)}
        </Alert>
      )}

      <TableContainer component={Paper} variant="outlined">
        <Table size="small">
          <TableHead>
            <TableRow>
              <TableCell>Nombre</TableCell>
              <TableCell>RUT</TableCell>
              <TableCell>Especialidades</TableCell>
              <TableCell align="center">CV</TableCell>
              <TableCell align="center">Títulos</TableCell>
              <TableCell align="center">Contrato</TableCell>
              <TableCell align="center">REUF</TableCell>
              <TableCell>Última Evaluación</TableCell>
              <TableCell>Estado</TableCell>
              <TableCell align="right">Acciones</TableCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {!relatorsQuery.isLoading && relators.length === 0 ? (
              <TableRow>
                <TableCell colSpan={10} align="center" sx={{ py: 4 }}>
                  <Typography variant="body2" color="text.secondary">
                    No hay relatores registrados aún.
                  </Typography>
                </TableCell>
              </TableRow>
            ) : (
              relators.map((r) => {
                const st = STATUS_META[r.status];
                return (
                  <TableRow key={r.id} hover>
                    <TableCell>
                      <Typography variant="body2" fontWeight={600}>
                        {r.full_name}
                      </Typography>
                      {r.email && (
                        <Typography variant="caption" color="text.secondary">
                          {r.email}
                        </Typography>
                      )}
                    </TableCell>
                    <TableCell>{r.rut}</TableCell>
                    <TableCell>
                      <Stack direction="row" spacing={0.5} flexWrap="wrap" useFlexGap>
                        {(r.specialties ?? []).slice(0, 3).map((sp) => (
                          <Chip key={sp} size="small" variant="outlined" label={sp} />
                        ))}
                      </Stack>
                    </TableCell>
                    <TableCell align="center">
                      <DocIcon present={Boolean(r.cv_key)} label="CV" />
                    </TableCell>
                    <TableCell align="center">
                      <DocIcon present={Boolean(r.degrees_key)} label="Títulos" />
                    </TableCell>
                    <TableCell align="center">
                      <DocIcon present={Boolean(r.contract_key)} label="Contrato" />
                    </TableCell>
                    <TableCell align="center">
                      <DocIcon present={Boolean(r.reuf_key)} label="REUF (opcional)" />
                    </TableCell>
                    <TableCell>{formatDate(r.last_evaluated_at)}</TableCell>
                    <TableCell>
                      <Chip size="small" color={st.color} label={st.label} />
                    </TableCell>
                    <TableCell align="right">
                      <Stack direction="row" spacing={0.5} justifyContent="flex-end">
                        <Tooltip title="Editar relator">
                          <IconButton size="small" onClick={() => openEdit(r)}>
                            <EditIcon fontSize="small" />
                          </IconButton>
                        </Tooltip>
                        <Tooltip title="Enlace Mágico de Carga (7 días)">
                          <IconButton
                            size="small"
                            color="primary"
                            disabled={magicLinkMutation.isPending}
                            onClick={() => magicLinkMutation.mutate(r)}
                          >
                            <LinkIcon fontSize="small" />
                          </IconButton>
                        </Tooltip>
                        <Tooltip title="Evaluar Desempeño">
                          <IconButton
                            size="small"
                            color="secondary"
                            onClick={() => setEvalTarget(r)}
                          >
                            <RateReviewIcon fontSize="small" />
                          </IconButton>
                        </Tooltip>
                      </Stack>
                    </TableCell>
                  </TableRow>
                );
              })
            )}
          </TableBody>
        </Table>
      </TableContainer>

      {/* Create / Edit Relator Dialog */}
      <Dialog open={dialogOpen} onClose={() => setDialogOpen(false)} maxWidth="sm" fullWidth>
        <DialogTitle>{editing ? 'Editar Relator' : 'Nuevo Relator'}</DialogTitle>
        <DialogContent dividers>
          <Stack spacing={2} mt={0.5}>
            {formError && <Alert severity="error">{formError}</Alert>}
            <TextField
              label="Nombre Completo"
              value={fullName}
              onChange={(e) => setFullName(e.target.value)}
              required
              fullWidth
            />
            <TextField
              label="RUT"
              value={rut}
              onChange={(e) => setRut(e.target.value)}
              disabled={editing !== null}
              placeholder="12.345.678-5"
              required
              fullWidth
            />
            <TextField
              label="Correo Electrónico"
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              fullWidth
            />
            <TextField
              label="WhatsApp / Teléfono"
              value={whatsapp}
              onChange={(e) => setWhatsapp(e.target.value)}
              placeholder="+56912345678"
              fullWidth
            />
            <TextField
              label="Especialidades (separadas por coma)"
              value={specialtiesText}
              onChange={(e) => setSpecialtiesText(e.target.value)}
              placeholder="Excel Avanzado, Liderazgo, Prevención de Riesgos"
              fullWidth
            />
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setDialogOpen(false)}>Cancelar</Button>
          <Button variant="contained" disabled={saveMutation.isPending} onClick={handleSave}>
            {saveMutation.isPending ? 'Guardando…' : 'Guardar'}
          </Button>
        </DialogActions>
      </Dialog>

      {evalTarget && (
        <EvaluationDialog
          open={Boolean(evalTarget)}
          subjectType="relator"
          subjectId={evalTarget.id}
          subjectName={evalTarget.full_name}
          onClose={() => setEvalTarget(null)}
        />
      )}
    </Stack>
  );
}
