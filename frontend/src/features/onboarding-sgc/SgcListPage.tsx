import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Alert,
  Box,
  Button,
  Chip,
  Divider,
  Drawer,
  FormControl,
  IconButton,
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
  Tooltip,
  Typography,
} from '@mui/material';
import AddIcon from '@mui/icons-material/Add';
import EditOutlinedIcon from '@mui/icons-material/EditOutlined';
import CheckCircleOutlineIcon from '@mui/icons-material/CheckCircleOutline';
import ContentCopyIcon from '@mui/icons-material/ContentCopy';
import CloseIcon from '@mui/icons-material/Close';
import VisibilityOutlinedIcon from '@mui/icons-material/VisibilityOutlined';
import DescriptionOutlinedIcon from '@mui/icons-material/DescriptionOutlined';
import { api } from '@/api/endpoints';
import { ApiError } from '@/api/client';
import {
  CLAUSE_LABELS,
  type ClauseNumber,
  type SgcDocument,
  type SgcDocumentStatus,
} from '@/domain/nch2728';
import { SGC_DOC_STATUS_DISPLAY } from '@/domain/statusLabels';
import { PageHeader } from '@/components/ui/PageHeader';
import { TableEmptyRow } from '@/components/ui/EmptyState';
import { TableSkeleton } from '@/components/ui/LoadingSkeleton';
import { monoSx, tabularSx, tokens } from '@/theme/tokens';

const CLAUSES: ClauseNumber[] = [4, 5, 6, 7, 8, 9, 10];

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
      <PageHeader
        title="Lista Maestra de Documentos y Registros"
        clauseTag="Cláusula 7.5"
        subtitle="Control de versiones e información documentada vigente del Sistema de Gestión de Calidad."
        actions={
          <Button variant="contained" startIcon={<AddIcon />} onClick={openCreateDrawer}>
            Nuevo Documento
          </Button>
        }
      />

      {actionError && (
        <Alert severity="error" onClose={() => setActionError(null)}>
          {actionError}
        </Alert>
      )}

      <Paper variant="outlined" sx={{ p: 2 }}>
        <Stack spacing={1.5}>
          <Stack direction="row" spacing={0.75} flexWrap="wrap" useFlexGap alignItems="center">
            <Typography variant="caption" color="text.secondary" sx={{ mr: 0.75, fontWeight: 600 }}>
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

          <Stack direction="row" spacing={0.75} flexWrap="wrap" useFlexGap alignItems="center">
            <Typography variant="caption" color="text.secondary" sx={{ mr: 0.75, fontWeight: 600 }}>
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
                label={SGC_DOC_STATUS_DISPLAY[st].label}
                size="small"
                color={statusFilter === st ? SGC_DOC_STATUS_DISPLAY[st].color : 'default'}
                variant={statusFilter === st ? 'filled' : 'outlined'}
                onClick={() => setStatusFilter(st)}
              />
            ))}
          </Stack>
        </Stack>
      </Paper>

      {docsQuery.isError && (
        <Alert severity="error">
          Error al cargar la Lista Maestra: {getErrorMessage(docsQuery.error)}
        </Alert>
      )}

      {docsQuery.isLoading ? (
        <TableSkeleton rows={5} />
      ) : (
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
              {documents.length === 0 ? (
                <TableEmptyRow
                  colSpan={7}
                  icon={<DescriptionOutlinedIcon fontSize="small" />}
                  title="Sin documentos que coincidan con el filtro"
                  description="Limpia los filtros activos o usa «Nuevo Documento» para registrar un procedimiento o registro controlado."
                />
              ) : (
                documents.map((doc) => {
                  const statusInfo = SGC_DOC_STATUS_DISPLAY[doc.status];
                  return (
                    <TableRow key={doc.id} hover>
                      <TableCell>
                        <Typography variant="body2" fontWeight={600} sx={monoSx}>
                          {doc.code}
                        </Typography>
                      </TableCell>
                      <TableCell>
                        <Typography variant="body2" fontWeight={500}>
                          {doc.title}
                        </Typography>
                      </TableCell>
                      <TableCell>
                        <Chip
                          size="small"
                          variant="outlined"
                          label={`Cl. ${doc.clause} · ${CLAUSE_LABELS[doc.clause]}`}
                        />
                      </TableCell>
                      <TableCell sx={monoSx}>{`v${doc.version}.0`}</TableCell>
                      <TableCell>
                        <Chip size="small" label={statusInfo.label} color={statusInfo.color} />
                      </TableCell>
                      <TableCell sx={tabularSx}>{formatDate(doc.approved_at)}</TableCell>
                      <TableCell align="right">
                        <Stack direction="row" spacing={0.5} justifyContent="flex-end">
                          <Tooltip
                            title={doc.status === 'draft' ? 'Editar borrador' : 'Ver documento'}
                          >
                            <IconButton
                              size="small"
                              aria-label={`${doc.status === 'draft' ? 'Editar' : 'Ver'} ${doc.code}`}
                              onClick={() => openEditDrawer(doc)}
                            >
                              {doc.status === 'draft' ? (
                                <EditOutlinedIcon fontSize="small" />
                              ) : (
                                <VisibilityOutlinedIcon fontSize="small" />
                              )}
                            </IconButton>
                          </Tooltip>
                          {doc.status === 'draft' && (
                            <Tooltip title="Aprobar documento">
                              <IconButton
                                size="small"
                                color="success"
                                aria-label={`Aprobar ${doc.code}`}
                                disabled={approveMutation.isPending}
                                onClick={() => approveMutation.mutate(doc.id)}
                              >
                                <CheckCircleOutlineIcon fontSize="small" />
                              </IconButton>
                            </Tooltip>
                          )}
                          {doc.status === 'approved' && (
                            <Tooltip title="Crear nueva versión (borrador)">
                              <IconButton
                                size="small"
                                color="primary"
                                aria-label={`Crear nueva versión de ${doc.code}`}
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
      )}

      <Drawer
        anchor="right"
        open={drawerOpen}
        onClose={() => setDrawerOpen(false)}
        PaperProps={{ sx: { width: { xs: '100%', sm: 560 }, p: 3 } }}
      >
        <Stack spacing={2.5} height="100%">
          <Stack direction="row" justifyContent="space-between" alignItems="center">
            <Typography variant="h6">
              {editingDoc ? (
                <>
                  <Typography component="span" variant="h6" sx={monoSx}>
                    {editingDoc.code} (v{editingDoc.version}.0)
                  </Typography>
                </>
              ) : (
                'Nuevo Documento SGC'
              )}
            </Typography>
            <IconButton onClick={() => setDrawerOpen(false)} aria-label="Cerrar">
              <CloseIcon />
            </IconButton>
          </Stack>

          <Divider />

          {isReadOnly && editingDoc && (
            <Alert severity="info">
              Este documento está en estado{' '}
              <strong>{SGC_DOC_STATUS_DISPLAY[editingDoc.status].label}</strong> y es inmutable por
              trazabilidad NCh 2728. Crea una <strong>Nueva Versión</strong> para modificarlo.
            </Alert>
          )}

          <TextField
            label="Código"
            value={code}
            onChange={(e) => setCode(e.target.value)}
            disabled={editingDoc !== null}
            placeholder="Ej: PRO-06"
            InputProps={{ sx: monoSx }}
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
            InputProps={{
              sx: { fontFamily: tokens.fonts.mono, fontSize: '0.84375rem', lineHeight: 1.55 },
            }}
            placeholder={'# Objetivo\nDescribe el alcance y responsabilidades...'}
          />

          <Box flexGrow={1} />

          <Divider />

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
