import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Alert,
  Box,
  Button,
  Chip,
  Drawer,
  FormControl,
  IconButton,
  InputLabel,
  LinearProgress,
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
  Tooltip,
  Typography,
} from '@mui/material';
import AddIcon from '@mui/icons-material/Add';
import EditIcon from '@mui/icons-material/Edit';
import CheckCircleIcon from '@mui/icons-material/CheckCircle';
import ContentCopyIcon from '@mui/icons-material/ContentCopy';
import CloseIcon from '@mui/icons-material/Close';
import VisibilityIcon from '@mui/icons-material/Visibility';
import { api } from '@/api/endpoints';
import { ApiError } from '@/api/client';
import {
  CLAUSE_LABELS,
  type ClauseNumber,
  type SgcDocument,
  type SgcDocumentStatus,
} from '@/domain/nch2728';

const CLAUSES: ClauseNumber[] = [4, 5, 6, 7, 8, 9, 10];

const STATUS_META: Record<
  SgcDocumentStatus,
  { label: string; color: 'default' | 'success' | 'warning' }
> = {
  draft: { label: 'Borrador', color: 'warning' },
  approved: { label: 'Vigente', color: 'success' },
  obsolete: { label: 'Obsoleto', color: 'default' },
};

function getErrorMessage(err: unknown): string {
  if (err instanceof ApiError) return err.message;
  if (err instanceof Error) return err.message;
  return 'Ocurrió un error al procesar la solicitud.';
}

function formatDate(iso?: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString('es-CL');
}

export function SgcListPage() {
  const queryClient = useQueryClient();

  const [clauseFilter, setClauseFilter] = useState<ClauseNumber | ''>('');
  const [statusFilter, setStatusFilter] = useState<SgcDocumentStatus | ''>('');
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [editingDoc, setEditingDoc] = useState<SgcDocument | null>(null);

  // Form state
  const [code, setCode] = useState('');
  const [title, setTitle] = useState('');
  const [clause, setClause] = useState<ClauseNumber>(4);
  const [contentMd, setContentMd] = useState('');
  const [actionError, setActionError] = useState<string | null>(null);

  const docsQuery = useQuery({
    queryKey: ['sgc-documents', clauseFilter, statusFilter],
    queryFn: () =>
      api.listSgcDocuments({
        clause: clauseFilter === '' ? undefined : clauseFilter,
        status: statusFilter === '' ? undefined : statusFilter,
        limit: 100,
      }),
  });

  const invalidate = () => {
    void queryClient.invalidateQueries({ queryKey: ['sgc-documents'] });
    void queryClient.invalidateQueries({ queryKey: ['readiness'] });
  };

  const createMutation = useMutation({
    mutationFn: () =>
      api.createSgcDocument({
        code: code.trim().toUpperCase(),
        title: title.trim(),
        clause,
        content_md: contentMd,
      }),
    onSuccess: () => {
      invalidate();
      setDrawerOpen(false);
    },
    onError: (err) => setActionError(getErrorMessage(err)),
  });

  const updateMutation = useMutation({
    mutationFn: () => {
      if (!editingDoc) throw new Error('Documento no seleccionado');
      return api.updateSgcDocument(editingDoc.id, {
        title: title.trim(),
        content_md: contentMd,
      });
    },
    onSuccess: () => {
      invalidate();
      setDrawerOpen(false);
    },
    onError: (err) => setActionError(getErrorMessage(err)),
  });

  const approveMutation = useMutation({
    mutationFn: (id: string) => api.approveSgcDocument(id),
    onSuccess: () => {
      setActionError(null);
      invalidate();
    },
    onError: (err) => setActionError(getErrorMessage(err)),
  });

  const newVersionMutation = useMutation({
    mutationFn: (doc: SgcDocument) => api.newSgcDocumentVersion(doc.id),
    onSuccess: (created) => {
      setActionError(null);
      invalidate();
      openEditDrawer(created);
    },
    onError: (err) => setActionError(getErrorMessage(err)),
  });

  const openCreateDrawer = () => {
    setActionError(null);
    setEditingDoc(null);
    setCode('');
    setTitle('');
    setClause(4);
    setContentMd('');
    setDrawerOpen(true);
  };

  const openEditDrawer = (doc: SgcDocument) => {
    setActionError(null);
    setEditingDoc(doc);
    setCode(doc.code);
    setTitle(doc.title);
    setClause(doc.clause);
    setContentMd(doc.content_md ?? '');
    setDrawerOpen(true);
  };

  const isReadOnly = editingDoc !== null && editingDoc.status !== 'draft';
  const isSaving = createMutation.isPending || updateMutation.isPending;

  const handleSave = () => {
    setActionError(null);
    if (!title.trim()) {
      setActionError('El título del documento es obligatorio.');
      return;
    }
    if (!editingDoc && !code.trim()) {
      setActionError('El código del documento (ej. PRO-06) es obligatorio.');
      return;
    }
    if (editingDoc) {
      updateMutation.mutate();
    } else {
      createMutation.mutate();
    }
  };

  const documents = docsQuery.data?.data ?? [];

  return (
    <Stack spacing={3}>
      <Stack direction={{ xs: 'column', sm: 'row' }} justifyContent="space-between" spacing={2}>
        <Box>
          <Typography variant="h5" fontWeight={600}>
            Lista Maestra de Documentos y Registros
          </Typography>
          <Typography variant="body2" color="text.secondary">
            Control de información documentada del SGC (NCh 2728:2015 — Cláusula 7.5).
          </Typography>
        </Box>
        <Button variant="contained" startIcon={<AddIcon />} onClick={openCreateDrawer}>
          Nuevo Documento
        </Button>
      </Stack>

      {actionError && (
        <Alert severity="error" onClose={() => setActionError(null)}>
          {actionError}
        </Alert>
      )}

      <Paper variant="outlined" sx={{ p: 2 }}>
        <Stack spacing={2}>
          <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap alignItems="center">
            <Typography variant="caption" color="text.secondary" sx={{ mr: 1 }}>
              Cláusula:
            </Typography>
            <Chip
              label="Todas"
              size="small"
              color={clauseFilter === '' ? 'primary' : 'default'}
              variant={clauseFilter === '' ? 'filled' : 'outlined'}
              onClick={() => setClauseFilter('')}
            />
            {CLAUSES.map((c) => (
              <Chip
                key={c}
                label={`Cl. ${c}`}
                size="small"
                color={clauseFilter === c ? 'primary' : 'default'}
                variant={clauseFilter === c ? 'filled' : 'outlined'}
                onClick={() => setClauseFilter(c)}
              />
            ))}
          </Stack>

          <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap alignItems="center">
            <Typography variant="caption" color="text.secondary" sx={{ mr: 1 }}>
              Estado:
            </Typography>
            <Chip
              label="Todos"
              size="small"
              color={statusFilter === '' ? 'primary' : 'default'}
              variant={statusFilter === '' ? 'filled' : 'outlined'}
              onClick={() => setStatusFilter('')}
            />
            {(['draft', 'approved', 'obsolete'] as SgcDocumentStatus[]).map((st) => (
              <Chip
                key={st}
                label={STATUS_META[st].label}
                size="small"
                color={statusFilter === st ? STATUS_META[st].color : 'default'}
                variant={statusFilter === st ? 'filled' : 'outlined'}
                onClick={() => setStatusFilter(st)}
              />
            ))}
          </Stack>
        </Stack>
      </Paper>

      {docsQuery.isLoading && <LinearProgress />}
      {docsQuery.isError && (
        <Alert severity="error">
          Error al cargar la Lista Maestra: {getErrorMessage(docsQuery.error)}
        </Alert>
      )}

      <TableContainer component={Paper} variant="outlined">
        <Table size="small">
          <TableHead>
            <TableRow>
              <TableCell>Código</TableCell>
              <TableCell>Título</TableCell>
              <TableCell>Cláusula</TableCell>
              <TableCell>Versión</TableCell>
              <TableCell>Estado</TableCell>
              <TableCell>Fecha Aprobación</TableCell>
              <TableCell align="right">Acciones</TableCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {!docsQuery.isLoading && documents.length === 0 ? (
              <TableRow>
                <TableCell colSpan={7} align="center" sx={{ py: 4 }}>
                  <Typography variant="body2" color="text.secondary">
                    No hay documentos que coincidan con los filtros seleccionados.
                  </Typography>
                </TableCell>
              </TableRow>
            ) : (
              documents.map((doc) => {
                const statusInfo = STATUS_META[doc.status];
                return (
                  <TableRow key={doc.id} hover>
                    <TableCell>
                      <Typography variant="body2" fontWeight={600}>
                        {doc.code}
                      </Typography>
                    </TableCell>
                    <TableCell>{doc.title}</TableCell>
                    <TableCell>
                      <Chip
                        size="small"
                        variant="outlined"
                        label={`Cl. ${doc.clause} · ${CLAUSE_LABELS[doc.clause]}`}
                      />
                    </TableCell>
                    <TableCell>{`v${doc.version}.0`}</TableCell>
                    <TableCell>
                      <Chip size="small" label={statusInfo.label} color={statusInfo.color} />
                    </TableCell>
                    <TableCell>{formatDate(doc.approved_at)}</TableCell>
                    <TableCell align="right">
                      <Stack direction="row" spacing={0.5} justifyContent="flex-end">
                        <Tooltip title={doc.status === 'draft' ? 'Editar borrador' : 'Ver documento'}>
                          <IconButton size="small" onClick={() => openEditDrawer(doc)}>
                            {doc.status === 'draft' ? (
                              <EditIcon fontSize="small" />
                            ) : (
                              <VisibilityIcon fontSize="small" />
                            )}
                          </IconButton>
                        </Tooltip>
                        {doc.status === 'draft' && (
                          <Tooltip title="Aprobar documento">
                            <IconButton
                              size="small"
                              color="success"
                              disabled={approveMutation.isPending}
                              onClick={() => approveMutation.mutate(doc.id)}
                            >
                              <CheckCircleIcon fontSize="small" />
                            </IconButton>
                          </Tooltip>
                        )}
                        {doc.status === 'approved' && (
                          <Tooltip title="Crear nueva versión (borrador)">
                            <IconButton
                              size="small"
                              color="primary"
                              disabled={newVersionMutation.isPending}
                              onClick={() => newVersionMutation.mutate(doc)}
                            >
                              <ContentCopyIcon fontSize="small" />
                            </IconButton>
                          </Tooltip>
                        )}
                      </Stack>
                    </TableCell>
                  </TableRow>
                );
              })
            )}
          </TableBody>
        </Table>
      </TableContainer>

      <Drawer
        anchor="right"
        open={drawerOpen}
        onClose={() => setDrawerOpen(false)}
        PaperProps={{ sx: { width: { xs: '100%', sm: 540 }, p: 3 } }}
      >
        <Stack spacing={2.5} height="100%">
          <Stack direction="row" justifyContent="space-between" alignItems="center">
            <Typography variant="h6">
              {editingDoc
                ? `${editingDoc.code} (v${editingDoc.version}.0)`
                : 'Nuevo Documento SGC'}
            </Typography>
            <IconButton onClick={() => setDrawerOpen(false)} aria-label="Cerrar">
              <CloseIcon />
            </IconButton>
          </Stack>

          {isReadOnly && (
            <Alert severity="info">
              Este documento está en estado <strong>{STATUS_META[editingDoc.status].label}</strong>{' '}
              y es inmutable por trazabilidad NCh 2728. Crea una <strong>Nueva Versión</strong> para
              modificarlo.
            </Alert>
          )}

          <TextField
            label="Código"
            value={code}
            onChange={(e) => setCode(e.target.value)}
            disabled={editingDoc !== null}
            placeholder="Ej: PRO-06"
            fullWidth
            required
          />

          <TextField
            label="Título"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            disabled={isReadOnly}
            fullWidth
            required
          />

          <FormControl fullWidth disabled={editingDoc !== null}>
            <InputLabel id="doc-clause-label">Cláusula NCh 2728:2015</InputLabel>
            <Select
              labelId="doc-clause-label"
              label="Cláusula NCh 2728:2015"
              value={clause}
              onChange={(e) => setClause(Number(e.target.value) as ClauseNumber)}
            >
              {CLAUSES.map((c) => (
                <MenuItem key={c} value={c}>
                  {`Cláusula ${c} — ${CLAUSE_LABELS[c]}`}
                </MenuItem>
              ))}
            </Select>
          </FormControl>

          <TextField
            label="Contenido (Markdown)"
            value={contentMd}
            onChange={(e) => setContentMd(e.target.value)}
            disabled={isReadOnly}
            multiline
            minRows={12}
            fullWidth
            placeholder="# Objetivo&#10;Describe el alcance y responsabilidades..."
          />

          <Box flexGrow={1} />

          <Stack direction="row" spacing={1} justifyContent="flex-end">
            <Button onClick={() => setDrawerOpen(false)}>Cerrar</Button>
            {!isReadOnly && (
              <Button variant="contained" onClick={handleSave} disabled={isSaving}>
                {isSaving ? 'Guardando…' : 'Guardar'}
              </Button>
            )}
          </Stack>
        </Stack>
      </Drawer>
    </Stack>
  );
}
