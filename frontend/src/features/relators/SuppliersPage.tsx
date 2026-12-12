import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Alert,
  Button,
  Chip,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControlLabel,
  IconButton,
  Paper,
  Stack,
  Switch,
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
import EditOutlinedIcon from '@mui/icons-material/EditOutlined';
import RateReviewOutlinedIcon from '@mui/icons-material/RateReviewOutlined';
import BusinessOutlinedIcon from '@mui/icons-material/BusinessOutlined';
import { api } from '@/api/endpoints';
import { ApiError } from '@/api/client';
import { formatRut, isValidRut } from '@/domain/rut';
import type { Supplier, SupplierRenewalStatus } from '@/domain/nch2728';
import { SUPPLIER_RENEWAL_DISPLAY } from '@/domain/statusLabels';
import { PageHeader } from '@/components/ui/PageHeader';
import { TableEmptyRow } from '@/components/ui/EmptyState';
import { TableSkeleton } from '@/components/ui/LoadingSkeleton';
import { monoSx, tabularSx } from '@/theme/tokens';
import { EvaluationDialog } from './EvaluationDialog';

function getErrorMessage(err: unknown): string {
  if (err instanceof ApiError) return err.message;
  if (err instanceof Error) return err.message;
  return 'Ocurrió un error al procesar la solicitud.';
}

export function SuppliersPage() {
  const queryClient = useQueryClient();

  const [dialogOpen, setDialogOpen] = useState(false);
  const [editing, setEditing] = useState<Supplier | null>(null);
  const [name, setName] = useState('');
  const [rut, setRut] = useState('');
  const [category, setCategory] = useState('');
  const [critical, setCritical] = useState(true);
  const [selectionCriteria, setSelectionCriteria] = useState('');
  const [nextEvalOn, setNextEvalOn] = useState('');
  const [formError, setFormError] = useState<string | null>(null);

  const [evalTarget, setEvalTarget] = useState<Supplier | null>(null);

  const suppliersQuery = useQuery({
    queryKey: ['suppliers'],
    queryFn: () => api.listSuppliers({ limit: 100 }),
  });

  const saveMutation = useMutation({
    mutationFn: () => {
      const payload = {
        name: name.trim(),
        rut: formatRut(rut),
        category: category.trim() || null,
        critical,
        selection_criteria: selectionCriteria.trim() || null,
        next_evaluation_on: nextEvalOn || null,
      };
      if (editing) {
        return api.updateSupplier(editing.id, payload);
      }
      return api.createSupplier(payload);
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['suppliers'] });
      void queryClient.invalidateQueries({ queryKey: ['readiness'] });
      setDialogOpen(false);
    },
    onError: (err) => setFormError(getErrorMessage(err)),
  });

  const openCreate = () => {
    setFormError(null);
    setEditing(null);
    setName('');
    setRut('');
    setCategory('');
    setCritical(true);
    setSelectionCriteria('');
    setNextEvalOn('');
    setDialogOpen(true);
  };

  const openEdit = (s: Supplier) => {
    setFormError(null);
    setEditing(s);
    setName(s.name);
    setRut(s.rut);
    setCategory(s.category ?? '');
    setCritical(s.critical);
    setSelectionCriteria(s.selection_criteria ?? '');
    setNextEvalOn(s.next_evaluation_on ?? '');
    setDialogOpen(true);
  };

  const handleSave = () => {
    setFormError(null);
    if (!name.trim()) {
      setFormError('El nombre del proveedor es obligatorio.');
      return;
    }
    if (!isValidRut(rut)) {
      setFormError('Ingresa un RUT chileno válido.');
      return;
    }
    saveMutation.mutate();
  };

  const suppliers = suppliersQuery.data?.data ?? [];

  return (
    <Stack spacing={3}>
      <PageHeader
        title="Proveedores Críticos"
        clauseTag="Cláusulas 7 / 8.4"
        subtitle="Registro de criterios de selección y evaluación anual de proveedores críticos del OTEC."
        actions={
          <Button variant="contained" startIcon={<AddIcon />} onClick={openCreate}>
            Nuevo Proveedor
          </Button>
        }
      />

      {suppliersQuery.isError && (
        <Alert severity="error">
          Error al cargar proveedores: {getErrorMessage(suppliersQuery.error)}
        </Alert>
      )}

      {suppliersQuery.isLoading ? (
        <TableSkeleton rows={3} />
      ) : (
        <TableContainer component={Paper} variant="outlined">
          <Table size="small">
            <TableHead>
              <TableRow>
                <TableCell>Proveedor</TableCell>
                <TableCell>RUT</TableCell>
                <TableCell>Categoría</TableCell>
                <TableCell>Crítico</TableCell>
                <TableCell>Última Nota</TableCell>
                <TableCell>Próxima Evaluación</TableCell>
                <TableCell align="right">Acciones</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {suppliers.length === 0 ? (
                <TableEmptyRow
                  colSpan={7}
                  icon={<BusinessOutlinedIcon fontSize="small" />}
                  title="Sin proveedores críticos registrados"
                  description="Registra tus proveedores clave (plataforma LMS, arriendo de salas, impresión o soporte) desde «Nuevo Proveedor»."
                />
              ) : (
                suppliers.map((s) => {
                  const renewal: SupplierRenewalStatus = s.renewal_status ?? 'vencida';
                  const badge = SUPPLIER_RENEWAL_DISPLAY[renewal];
                  return (
                    <TableRow key={s.id} hover>
                      <TableCell>
                        <Typography variant="body2" fontWeight={600}>
                          {s.name}
                        </Typography>
                      </TableCell>
                      <TableCell sx={monoSx}>{s.rut}</TableCell>
                      <TableCell>{s.category || '—'}</TableCell>
                      <TableCell>
                        <Chip
                          size="small"
                          variant={s.critical ? 'filled' : 'outlined'}
                          color={s.critical ? 'warning' : 'default'}
                          label={s.critical ? 'Crítico' : 'Estándar'}
                        />
                      </TableCell>
                      <TableCell sx={tabularSx}>
                        {typeof s.last_score === 'number' ? `${s.last_score.toFixed(1)} / 5` : '—'}
                      </TableCell>
                      <TableCell>
                        <Stack direction="row" spacing={1} alignItems="center">
                          <Chip size="small" color={badge.color} label={badge.label} />
                          {s.next_evaluation_on && (
                            <Typography variant="caption" color="text.secondary" sx={tabularSx}>
                              {s.next_evaluation_on}
                            </Typography>
                          )}
                        </Stack>
                      </TableCell>
                      <TableCell align="right">
                        <Stack direction="row" spacing={0.5} justifyContent="flex-end">
                          <Tooltip title="Editar proveedor">
                            <IconButton
                              size="small"
                              aria-label={`Editar proveedor ${s.name}`}
                              onClick={() => openEdit(s)}
                            >
                              <EditOutlinedIcon fontSize="small" />
                            </IconButton>
                          </Tooltip>
                          <Tooltip title="Evaluar proveedor">
                            <IconButton
                              size="small"
                              color="primary"
                              aria-label={`Evaluar proveedor ${s.name}`}
                              onClick={() => setEvalTarget(s)}
                            >
                              <RateReviewOutlinedIcon fontSize="small" />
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
      )}

      {/* Create / Edit Supplier Dialog */}
      <Dialog open={dialogOpen} onClose={() => setDialogOpen(false)} maxWidth="sm" fullWidth>
        <DialogTitle>{editing ? 'Editar Proveedor' : 'Nuevo Proveedor Crítico'}</DialogTitle>
        <DialogContent dividers>
          <Stack spacing={2} mt={0.5}>
            {formError && <Alert severity="error">{formError}</Alert>}
            <TextField
              label="Razón Social / Nombre"
              value={name}
              onChange={(e) => setName(e.target.value)}
              required
              fullWidth
            />
            <TextField
              label="RUT"
              value={rut}
              onChange={(e) => setRut(e.target.value)}
              onBlur={() => {
                if (rut.trim().length >= 2) setRut(formatRut(rut));
              }}
              placeholder="76.123.456-K"
              required
              fullWidth
            />
            <TextField
              label="Categoría"
              value={category}
              onChange={(e) => setCategory(e.target.value)}
              placeholder="Plataforma LMS, Arriendo Salas, Catering, Imprenta..."
              fullWidth
            />
            <TextField
              label="Criterios de Selección"
              value={selectionCriteria}
              onChange={(e) => setSelectionCriteria(e.target.value)}
              multiline
              minRows={2}
              fullWidth
            />
            <TextField
              label="Fecha Próxima Evaluación"
              type="date"
              value={nextEvalOn}
              onChange={(e) => setNextEvalOn(e.target.value)}
              InputLabelProps={{ shrink: true }}
              fullWidth
            />
            <FormControlLabel
              control={<Switch checked={critical} onChange={(e) => setCritical(e.target.checked)} />}
              label="Proveedor Crítico para el SGC"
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
          subjectType="supplier"
          subjectId={evalTarget.id}
          subjectName={evalTarget.name}
          onClose={() => setEvalTarget(null)}
        />
      )}
    </Stack>
  );
}
