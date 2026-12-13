import { useState } from 'react';
import { useTenant } from '@/app/TenantContext';
import { missingEvidence } from './evidence';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Alert,
  Button,
  Chip,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControl,
  FormControlLabel,
  IconButton,
  InputLabel,
  LinearProgress,
  MenuItem,
  Paper,
  Select,
  Stack,
  Switch,
  Tab,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  Tabs,
  TextField,
  Tooltip,
  Typography,
} from '@mui/material';
import AddIcon from '@mui/icons-material/Add';
import EditOutlinedIcon from '@mui/icons-material/EditOutlined';
import WarningAmberIcon from '@mui/icons-material/WarningAmber';
import FolderOpenOutlinedIcon from '@mui/icons-material/FolderOpenOutlined';
import SchoolOutlinedIcon from '@mui/icons-material/SchoolOutlined';
import { api } from '@/api/endpoints';
import { ApiError } from '@/api/client';
import { UpgradePlanDialog } from '@/features/billing/UpgradePlanDialog';
import type { Course, CourseRun, Modality } from '@/domain/nch2728';
import {
  COURSE_RUN_STATUS_DISPLAY,
  MODALITY_DISPLAY,
  RELATOR_STATUS_DISPLAY,
} from '@/domain/statusLabels';
import { PageHeader } from '@/components/ui/PageHeader';
import { TableEmptyRow } from '@/components/ui/EmptyState';
import { TableSkeleton } from '@/components/ui/LoadingSkeleton';
import { monoSx, tabularSx } from '@/theme/tokens';

function getErrorMessage(err: unknown): string {
  if (err instanceof ApiError) return err.message;
  if (err instanceof Error) return err.message;
  return 'Ocurrió un error al procesar la solicitud.';
}

function countChecklist(run: CourseRun): { done: number; total: number } {
  const c = run.checklist;
  if (!c) return { done: 0, total: 6 };
  if (typeof c.completed_count === 'number' && typeof c.total_count === 'number') {
    return { done: c.completed_count, total: c.total_count };
  }
  const items = [
    c.syllabus_linked,
    c.relator_habilitado,
    c.attendance_attached,
    c.grades_recorded,
    c.surveys_collected,
    c.diplomas_issued,
  ];
  return { done: items.filter(Boolean).length, total: 6 };
}

export function CoursesPage() {
  const { activeOrganizationId } = useTenant();
  return <CourseList key={activeOrganizationId} />;
}

const pageSize = 100;

function CourseList() {
  const navigate = useNavigate();
  const { activeOrganizationId, activeOrganization, isLoadingOrganizations } = useTenant();
  const readOnly = isLoadingOrganizations || activeOrganization?.role === 'consultant';
  const [params, setParams] = useSearchParams();
  const rawYear = params.get('year');
  const year = rawYear === null ? undefined : Number(rawYear);
  const pendingFilter = params.get('incomplete');
  const incomplete = pendingFilter === 'true';
  const offset = Number(params.get('offset') ?? 0);
  const invalid =
    (rawYear !== null && !/^[1-9]\d{3}$/.test(rawYear)) ||
    (incomplete && !year) ||
    (pendingFilter !== null && !['true', 'false'].includes(pendingFilter)) ||
    !Number.isSafeInteger(offset) ||
    offset < 0 ||
    offset % pageSize !== 0 ||
    ['year', 'offset', 'incomplete'].some((key) => params.getAll(key).length > 1);
  const changePage = (next: number) => {
    const updated = new URLSearchParams(params);
    updated.set('offset', String(next));
    setParams(updated);
  };
  const openFolder = (id: string) =>
    navigate({ pathname: '/cursos/' + id, search: params.toString() });
  const queryClient = useQueryClient();

  const [tab, setTab] = useState(0);
  const [actionError, setActionError] = useState<string | null>(null);
  const [upgradeModalReason, setUpgradeModalReason] = useState<string | null>(null);

  // Create Run dialog state
  const [runDialogOpen, setRunDialogOpen] = useState(false);
  const [runCourseId, setRunCourseId] = useState('');
  const [runRelatorId, setRunRelatorId] = useState('');
  const [runClientCompany, setRunClientCompany] = useState('');
  const [runOticName, setRunOticName] = useState('');
  const [runStartsOn, setRunStartsOn] = useState('');
  const [runEndsOn, setRunEndsOn] = useState('');

  // Create/Edit Course dialog state
  const [courseDialogOpen, setCourseDialogOpen] = useState(false);
  const [editingCourse, setEditingCourse] = useState<Course | null>(null);
  const [courseName, setCourseName] = useState('');
  const [courseSenceCode, setCourseSenceCode] = useState('');
  const [courseModality, setCourseModality] = useState<Modality>('presencial');
  const [courseHours, setCourseHours] = useState('16');
  const [courseObjectives, setCourseObjectives] = useState('');
  const [courseEvalMethod, setCourseEvalMethod] = useState('');
  const [courseActive, setCourseActive] = useState(true);

  const runsQuery = useQuery({
    queryKey: ['course-runs', activeOrganizationId, year, incomplete, offset],
    enabled: !invalid,
    refetchOnMount: 'always',
    queryFn: () => api.listCourseRuns({ limit: pageSize, offset, year, incomplete }),
  });

  const coursesQuery = useQuery({
    queryKey: ['courses', activeOrganizationId],
    queryFn: () => api.listCourses({ limit: 100 }),
  });

  const relatorsQuery = useQuery({
    queryKey: ['relators', activeOrganizationId],
    queryFn: () => api.listRelators({ limit: 100 }),
  });

  const handleMutationError = (err: unknown) => {
    if (
      err instanceof ApiError &&
      (err.status === 402 || err.code === 'PLAN_LIMIT_EXCEEDED' || err.code === 'TRIAL_EXPIRED')
    ) {
      setRunDialogOpen(false);
      setCourseDialogOpen(false);
      setUpgradeModalReason(err.message);
      setActionError(err.message);
      return;
    }
    setActionError(getErrorMessage(err));
  };

  const createRunMutation = useMutation({
    mutationFn: () =>
      api.createCourseRun({
        course_id: runCourseId,
        relator_id: runRelatorId || null,
        client_company: runClientCompany.trim() || null,
        otic_name: runOticName.trim() || null,
        starts_on: runStartsOn,
        ends_on: runEndsOn || null,
        unlock_diploma_on_survey: true,
      }),
    onSuccess: (res) => {
      void queryClient.invalidateQueries({ queryKey: ['course-runs'] });
      void queryClient.invalidateQueries({ queryKey: ['billing-subscription'] });
      setRunDialogOpen(false);
      navigate(`/cursos/${res.course_run.id}`);
    },
    onError: handleMutationError,
  });

  const saveCourseMutation = useMutation({
    mutationFn: () => {
      const payload = {
        name: courseName.trim(),
        sence_code: courseSenceCode.trim() || null,
        modality: courseModality,
        duration_hours: Number(courseHours) || 1,
        objectives: courseObjectives.trim() || null,
        evaluation_method: courseEvalMethod.trim() || null,
        active: courseActive,
      };
      if (editingCourse) {
        return api.updateCourse(editingCourse.id, payload);
      }
      return api.createCourse(payload);
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['courses'] });
      setCourseDialogOpen(false);
    },
    onError: handleMutationError,
  });

  const toggleCourseActiveMutation = useMutation({
    mutationFn: (course: Course) => api.updateCourse(course.id, { active: !course.active }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['courses'] });
    },
    onError: handleMutationError,
  });

  const openCreateCourse = () => {
    setActionError(null);
    setEditingCourse(null);
    setCourseName('');
    setCourseSenceCode('');
    setCourseModality('presencial');
    setCourseHours('16');
    setCourseObjectives('');
    setCourseEvalMethod('');
    setCourseActive(true);
    setCourseDialogOpen(true);
  };

  const openEditCourse = (c: Course) => {
    setActionError(null);
    setEditingCourse(c);
    setCourseName(c.name);
    setCourseSenceCode(c.sence_code ?? '');
    setCourseModality(c.modality);
    setCourseHours(String(c.duration_hours));
    setCourseObjectives(c.objectives ?? '');
    setCourseEvalMethod(c.evaluation_method ?? '');
    setCourseActive(c.active);
    setCourseDialogOpen(true);
  };

  const openCreateRun = () => {
    setActionError(null);
    setRunCourseId(coursesQuery.data?.data[0]?.id ?? '');
    setRunRelatorId('');
    setRunClientCompany('');
    setRunOticName('');
    setRunStartsOn(new Date().toISOString().slice(0, 10));
    setRunEndsOn('');
    setRunDialogOpen(true);
  };

  if (invalid)
    return (
      <Alert severity="error" action={<Button onClick={() => setParams({})}>Ver todos</Button>}>
        Filtro de cursos inválido
      </Alert>
    );
  const meta = runsQuery.data?.meta;
  const runs = runsQuery.data?.data ?? [];
  const courses = coursesQuery.data?.data ?? [];
  const relators = relatorsQuery.data?.data ?? [];

  return (
    <Stack spacing={3}>
      <PageHeader
        title="Cursos y Carpetas de Ejecución"
        clauseTag="Cláusula 8"
        subtitle="Operación de cursos SENCE y respaldo documental trazable por ejecución."
        actions={
          readOnly ? null : tab === 0 ? (
            <Button variant="contained" startIcon={<AddIcon />} onClick={openCreateRun}>
              Nueva Ejecución
            </Button>
          ) : (
            <Button variant="contained" startIcon={<AddIcon />} onClick={openCreateCourse}>
              Nuevo Curso en Catálogo
            </Button>
          )
        }
      />

      {actionError && (
        <Alert severity="error" onClose={() => setActionError(null)}>
          {actionError}
        </Alert>
      )}

      <Paper variant="outlined" sx={{ borderBottomLeftRadius: 0, borderBottomRightRadius: 0 }}>
        <Tabs value={tab} onChange={(_, v: number) => setTab(v)}>
          <Tab label={`Ejecuciones (Carpetas de Curso) (${meta?.total ?? 0})`} />
          <Tab label={`Catálogo de Cursos (${courses.length})`} />
        </Tabs>
      </Paper>

      {tab === 0 && (
        <>
          {runsQuery.isError && (
            <Alert severity="error">
              Error al cargar ejecuciones: {getErrorMessage(runsQuery.error)}
            </Alert>
          )}
          {year && (
            <Stack direction="row" alignItems="center" flexWrap="wrap" gap={1}>
              <Typography variant="subtitle2">
                Ciclo {year} · {incomplete ? 'Carpetas pendientes' : 'Todas las ejecuciones'}
              </Typography>
              {meta && !runsQuery.isError && (
                <Typography variant="body2">
                  Estado actual: {meta.complete} de {meta.cycle_total} carpetas completas
                </Typography>
              )}
              <Button onClick={() => void runsQuery.refetch()} disabled={runsQuery.isFetching}>
                Actualizar
              </Button>
              <Button onClick={() => setParams({})}>Ver todos los cursos</Button>
            </Stack>
          )}
          {runsQuery.isError ? null : runsQuery.isLoading ? (
            <TableSkeleton rows={4} />
          ) : (
            <TableContainer component={Paper} variant="outlined">
              <Table size="small">
                <TableHead>
                  <TableRow>
                    <TableCell>Curso / Código SENCE</TableCell>
                    <TableCell>Modalidad</TableCell>
                    <TableCell>Fechas</TableCell>
                    <TableCell>Relator</TableCell>
                    <TableCell>Carpeta Cl. 8</TableCell>
                    <TableCell>Estado</TableCell>
                    <TableCell align="right">Carpeta</TableCell>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {runs.length === 0 ? (
                    <TableEmptyRow
                      colSpan={7}
                      icon={<FolderOpenOutlinedIcon fontSize="small" />}
                      title={
                        offset
                          ? 'Sin resultados en esta página'
                          : !year
                            ? 'Sin ejecuciones de cursos registradas'
                            : meta?.cycle_total
                              ? 'Sin carpetas pendientes'
                              : 'Sin ejecuciones en este período'
                      }
                      description={
                        year || readOnly
                          ? undefined
                          : 'Usa «Nueva Ejecución» para abrir tu primera Carpeta del Curso.'
                      }
                    />
                  ) : (
                    runs.map((run) => {
                      const { done, total } = countChecklist(run);
                      const pct = Math.round((done / total) * 100);
                      const relatorWarn =
                        run.relator_id && run.relator_status && run.relator_status !== 'habilitado';
                      const statusInfo = COURSE_RUN_STATUS_DISPLAY[run.status] ?? {
                        label: run.status,
                        color: 'default' as const,
                      };

                      return (
                        <TableRow
                          key={run.id}
                          hover
                          tabIndex={0}
                          sx={{ cursor: 'pointer' }}
                          onClick={() => openFolder(run.id)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' || e.key === ' ') {
                              e.preventDefault();
                              openFolder(run.id);
                            }
                          }}
                        >
                          <TableCell>
                            <Typography variant="body2" fontWeight={600}>
                              {run.course_name || 'Curso'}
                            </Typography>
                            <Typography variant="caption" color="text.secondary">
                              {run.sence_code ? (
                                <Typography component="span" variant="caption" sx={monoSx}>
                                  SENCE {run.sence_code}
                                </Typography>
                              ) : (
                                'Sin Código SENCE'
                              )}
                              {run.client_company ? ` · ${run.client_company}` : ''}
                            </Typography>
                          </TableCell>
                          <TableCell>
                            {run.modality ? (
                              <Chip
                                size="small"
                                variant="outlined"
                                label={MODALITY_DISPLAY[run.modality]}
                              />
                            ) : (
                              '—'
                            )}
                          </TableCell>
                          <TableCell>
                            <Typography variant="body2" sx={tabularSx}>
                              {run.starts_on}
                              {run.ends_on ? ` → ${run.ends_on}` : ''}
                            </Typography>
                          </TableCell>
                          <TableCell>
                            {run.relator_name ? (
                              <Stack direction="row" spacing={0.5} alignItems="center">
                                <Typography variant="body2">{run.relator_name}</Typography>
                                {relatorWarn && (
                                  <Tooltip title="Relator no habilitado (documentos pendientes o evaluación vencida)">
                                    <WarningAmberIcon color="warning" fontSize="small" />
                                  </Tooltip>
                                )}
                              </Stack>
                            ) : (
                              <Typography variant="caption" color="text.secondary">
                                Sin asignar
                              </Typography>
                            )}
                          </TableCell>
                          <TableCell sx={{ minWidth: 150 }}>
                            <Stack spacing={0.5}>
                              <Typography variant="caption" fontWeight={600} sx={tabularSx}>
                                {done}/{total} evidencias
                              </Typography>
                              {run.checklist && (
                                <Typography variant="caption">
                                  {missingEvidence(run.checklist)}
                                </Typography>
                              )}
                              <LinearProgress
                                variant="determinate"
                                value={pct}
                                color={done === total ? 'success' : 'primary'}
                              />
                            </Stack>
                          </TableCell>
                          <TableCell>
                            <Chip size="small" label={statusInfo.label} color={statusInfo.color} />
                          </TableCell>
                          <TableCell align="right" onClick={(e) => e.stopPropagation()}>
                            <Tooltip title="Abrir Carpeta del Curso">
                              <IconButton
                                size="small"
                                color="primary"
                                aria-label={`Abrir carpeta ${run.course_name || 'del curso'}`}
                                onClick={() => openFolder(run.id)}
                              >
                                <FolderOpenOutlinedIcon fontSize="small" />
                              </IconButton>
                            </Tooltip>
                          </TableCell>
                        </TableRow>
                      );
                    })
                  )}
                </TableBody>
              </Table>
            </TableContainer>
          )}
          {meta && !runsQuery.isError && (offset > 0 || meta.total > pageSize) && (
            <Stack direction="row" alignItems="center" spacing={2}>
              <Button disabled={!offset} onClick={() => changePage(offset - pageSize)}>
                Anterior
              </Button>
              <Typography>Página {1 + offset / pageSize}</Typography>
              <Button
                disabled={offset + pageSize >= meta.total}
                onClick={() => changePage(offset + pageSize)}
              >
                Siguiente
              </Button>
            </Stack>
          )}
        </>
      )}

      {tab === 1 && (
        <>
          {coursesQuery.isError && (
            <Alert severity="error">
              Error al cargar el catálogo: {getErrorMessage(coursesQuery.error)}
            </Alert>
          )}
          {coursesQuery.isLoading ? (
            <TableSkeleton rows={4} />
          ) : (
            <TableContainer component={Paper} variant="outlined">
              <Table size="small">
                <TableHead>
                  <TableRow>
                    <TableCell>Nombre del Curso</TableCell>
                    <TableCell>Código SENCE</TableCell>
                    <TableCell>Modalidad</TableCell>
                    <TableCell>Horas</TableCell>
                    <TableCell>Activo</TableCell>
                    <TableCell align="right">Acciones</TableCell>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {courses.length === 0 ? (
                    <TableEmptyRow
                      colSpan={6}
                      icon={<SchoolOutlinedIcon fontSize="small" />}
                      title="Catálogo de cursos vacío"
                      description="Registra tus programas base con Código SENCE, horas, modalidad y diseño instruccional desde «Nuevo Curso en Catálogo»."
                    />
                  ) : (
                    courses.map((course) => (
                      <TableRow key={course.id} hover>
                        <TableCell>
                          <Typography variant="body2" fontWeight={600}>
                            {course.name}
                          </Typography>
                        </TableCell>
                        <TableCell sx={monoSx}>{course.sence_code || '—'}</TableCell>
                        <TableCell>
                          <Chip
                            size="small"
                            variant="outlined"
                            label={MODALITY_DISPLAY[course.modality]}
                          />
                        </TableCell>
                        <TableCell sx={tabularSx}>{course.duration_hours} hrs</TableCell>
                        <TableCell>
                          <Switch
                            size="small"
                            disabled={readOnly}
                            checked={course.active}
                            inputProps={{
                              'aria-label': `Curso activo ${course.name}`,
                            }}
                            onChange={() => toggleCourseActiveMutation.mutate(course)}
                          />
                        </TableCell>
                        <TableCell align="right">
                          <Tooltip title="Editar curso">
                            <IconButton
                              size="small"
                              aria-label={`Editar curso ${course.name}`}
                              disabled={readOnly}
                              onClick={() => openEditCourse(course)}
                            >
                              <EditOutlinedIcon fontSize="small" />
                            </IconButton>
                          </Tooltip>
                        </TableCell>
                      </TableRow>
                    ))
                  )}
                </TableBody>
              </Table>
            </TableContainer>
          )}
        </>
      )}

      {/* Create Course Run Dialog */}
      <Dialog open={runDialogOpen} onClose={() => setRunDialogOpen(false)} maxWidth="sm" fullWidth>
        <DialogTitle>Nueva Ejecución (Carpeta del Curso)</DialogTitle>
        <DialogContent dividers>
          <Stack spacing={2} mt={0.5}>
            <FormControl fullWidth required>
              <InputLabel id="run-course-label">Curso del Catálogo</InputLabel>
              <Select
                labelId="run-course-label"
                label="Curso del Catálogo"
                value={runCourseId}
                onChange={(e) => setRunCourseId(e.target.value)}
              >
                {courses.map((c) => (
                  <MenuItem key={c.id} value={c.id}>
                    {c.name} {c.sence_code ? `(${c.sence_code})` : ''}
                  </MenuItem>
                ))}
              </Select>
            </FormControl>

            <FormControl fullWidth>
              <InputLabel id="run-relator-label">Relator Asignado (opcional)</InputLabel>
              <Select
                labelId="run-relator-label"
                label="Relator Asignado (opcional)"
                value={runRelatorId}
                onChange={(e) => setRunRelatorId(e.target.value)}
              >
                <MenuItem value="">Sin asignar</MenuItem>
                {relators.map((r) => {
                  const statusLabel = RELATOR_STATUS_DISPLAY[r.status]?.label ?? r.status;
                  return (
                    <MenuItem key={r.id} value={r.id}>
                      {r.full_name} (
                      {r.status === 'habilitado' ? 'Habilitado' : `Atención: ${statusLabel}`})
                    </MenuItem>
                  );
                })}
              </Select>
            </FormControl>

            <TextField
              label="Empresa Cliente (opcional)"
              value={runClientCompany}
              onChange={(e) => setRunClientCompany(e.target.value)}
              fullWidth
            />

            <TextField
              label="OTIC (opcional)"
              value={runOticName}
              onChange={(e) => setRunOticName(e.target.value)}
              placeholder="Ej: OTIC Sofofa, OTIC CChC"
              fullWidth
            />

            <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
              <TextField
                label="Fecha de Inicio"
                type="date"
                value={runStartsOn}
                onChange={(e) => setRunStartsOn(e.target.value)}
                InputLabelProps={{ shrink: true }}
                required
                fullWidth
              />
              <TextField
                label="Fecha de Término"
                type="date"
                value={runEndsOn}
                onChange={(e) => setRunEndsOn(e.target.value)}
                InputLabelProps={{ shrink: true }}
                fullWidth
              />
            </Stack>
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setRunDialogOpen(false)}>Cancelar</Button>
          <Button
            variant="contained"
            disabled={!runCourseId || !runStartsOn || createRunMutation.isPending}
            onClick={() => createRunMutation.mutate()}
          >
            {createRunMutation.isPending ? 'Creando…' : 'Crear Ejecución'}
          </Button>
        </DialogActions>
      </Dialog>

      {/* Create / Edit Course Dialog */}
      <Dialog
        open={courseDialogOpen}
        onClose={() => setCourseDialogOpen(false)}
        maxWidth="sm"
        fullWidth
      >
        <DialogTitle>
          {editingCourse ? 'Editar Curso del Catálogo' : 'Nuevo Curso en Catálogo'}
        </DialogTitle>
        <DialogContent dividers>
          <Stack spacing={2} mt={0.5}>
            <TextField
              label="Nombre del Curso"
              value={courseName}
              onChange={(e) => setCourseName(e.target.value)}
              required
              fullWidth
            />
            <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
              <TextField
                label="Código SENCE (opcional)"
                value={courseSenceCode}
                onChange={(e) => setCourseSenceCode(e.target.value)}
                placeholder="Ej: 1237991001"
                fullWidth
              />
              <TextField
                label="Duración (horas)"
                type="number"
                value={courseHours}
                onChange={(e) => setCourseHours(e.target.value)}
                inputProps={{ min: 1 }}
                required
                fullWidth
              />
            </Stack>
            <FormControl fullWidth>
              <InputLabel id="course-modality-label">Modalidad</InputLabel>
              <Select
                labelId="course-modality-label"
                label="Modalidad"
                value={courseModality}
                onChange={(e) => setCourseModality(e.target.value as Modality)}
              >
                <MenuItem value="presencial">Presencial</MenuItem>
                <MenuItem value="sincronico">Sincrónico</MenuItem>
                <MenuItem value="elearning">E-Learning</MenuItem>
              </Select>
            </FormControl>
            <TextField
              label="Objetivos de Aprendizaje"
              value={courseObjectives}
              onChange={(e) => setCourseObjectives(e.target.value)}
              multiline
              minRows={2}
              fullWidth
            />
            <TextField
              label="Método de Evaluación"
              value={courseEvalMethod}
              onChange={(e) => setCourseEvalMethod(e.target.value)}
              placeholder="Ej: Prueba teórica + práctica (nota mínima 4,0 y 75% asistencia)"
              fullWidth
            />
            <FormControlLabel
              control={
                <Switch
                  checked={courseActive}
                  onChange={(e) => setCourseActive(e.target.checked)}
                />
              }
              label="Curso activo en catálogo"
            />
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setCourseDialogOpen(false)}>Cancelar</Button>
          <Button
            variant="contained"
            disabled={!courseName.trim() || saveCourseMutation.isPending}
            onClick={() => saveCourseMutation.mutate()}
          >
            {saveCourseMutation.isPending ? 'Guardando…' : 'Guardar'}
          </Button>
        </DialogActions>
      </Dialog>

      <UpgradePlanDialog
        open={Boolean(upgradeModalReason)}
        onClose={() => setUpgradeModalReason(null)}
        reasonMessage={upgradeModalReason}
      />
    </Stack>
  );
}
