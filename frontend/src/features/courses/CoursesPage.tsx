import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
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
import EditIcon from '@mui/icons-material/Edit';
import WarningAmberIcon from '@mui/icons-material/WarningAmber';
import FolderOpenIcon from '@mui/icons-material/FolderOpen';
import { api } from '@/api/endpoints';
import { ApiError } from '@/api/client';
import { UpgradePlanDialog } from '@/features/billing/UpgradePlanDialog';
import type { Course, CourseRun, Modality } from '@/domain/nch2728';

const MODALITY_LABELS: Record<Modality, string> = {
  presencial: 'Presencial',
  sincronico: 'Sincrónico',
  elearning: 'E-Learning',
};

const RUN_STATUS_META: Record<
  CourseRun['status'],
  { label: string; color: 'default' | 'info' | 'success' | 'error' }
> = {
  planned: { label: 'Planificado', color: 'default' },
  in_progress: { label: 'En Ejecución', color: 'info' },
  active: { label: 'En Ejecución', color: 'info' },
  closed: { label: 'Cerrado', color: 'success' },
  cancelled: { label: 'Cancelado', color: 'error' },
};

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
  const navigate = useNavigate();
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
    queryKey: ['course-runs'],
    queryFn: () => api.listCourseRuns({ limit: 100 }),
  });

  const coursesQuery = useQuery({
    queryKey: ['courses'],
    queryFn: () => api.listCourses({ limit: 100 }),
  });

  const relatorsQuery = useQuery({
    queryKey: ['relators'],
    queryFn: () => api.listRelators({ limit: 100 }),
  });

  const handleMutationError = (err: unknown) => {
    if (
      err instanceof ApiError &&
      (err.status === 402 ||
        err.code === 'PLAN_LIMIT_EXCEEDED' ||
        err.code === 'TRIAL_EXPIRED')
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

  const runs = runsQuery.data?.data ?? [];
  const courses = coursesQuery.data?.data ?? [];
  const relators = relatorsQuery.data?.data ?? [];

  return (
    <Stack spacing={3}>
      <Stack direction={{ xs: 'column', sm: 'row' }} justifyContent="space-between" spacing={2}>
        <Box>
          <Typography variant="h5" fontWeight={600}>
            Cursos y Carpetas de Ejecución
          </Typography>
          <Typography variant="body2" color="text.secondary">
            Operación de cursos SENCE y respaldo documental por ejecución (NCh 2728 — Cláusula 8).
          </Typography>
        </Box>
        {tab === 0 ? (
          <Button variant="contained" startIcon={<AddIcon />} onClick={openCreateRun}>
            Nueva Ejecución
          </Button>
        ) : (
          <Button variant="contained" startIcon={<AddIcon />} onClick={openCreateCourse}>
            Nuevo Curso en Catálogo
          </Button>
        )}
      </Stack>

      {actionError && (
        <Alert severity="error" onClose={() => setActionError(null)}>
          {actionError}
        </Alert>
      )}

      <Paper variant="outlined">
        <Tabs value={tab} onChange={(_, v: number) => setTab(v)}>
          <Tab label={`Ejecuciones (Carpetas de Curso) (${runs.length})`} />
          <Tab label={`Catálogo de Cursos (${courses.length})`} />
        </Tabs>
      </Paper>

      {tab === 0 && (
        <>
          {runsQuery.isLoading && <LinearProgress />}
          {runsQuery.isError && (
            <Alert severity="error">
              Error al cargar ejecuciones: {getErrorMessage(runsQuery.error)}
            </Alert>
          )}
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
                {!runsQuery.isLoading && runs.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={7} align="center" sx={{ py: 4 }}>
                      <Typography variant="body2" color="text.secondary">
                        Aún no hay ejecuciones registradas. Crea la primera desde &ldquo;Nueva
                        Ejecución&rdquo;.
                      </Typography>
                    </TableCell>
                  </TableRow>
                ) : (
                  runs.map((run) => {
                    const { done, total } = countChecklist(run);
                    const pct = Math.round((done / total) * 100);
                    const relatorWarn =
                      run.relator_id && run.relator_status && run.relator_status !== 'habilitado';
                    const statusInfo = RUN_STATUS_META[run.status] ?? {
                      label: run.status,
                      color: 'default' as const,
                    };

                    return (
                      <TableRow
                        key={run.id}
                        hover
                        sx={{ cursor: 'pointer' }}
                        onClick={() => navigate(`/cursos/${run.id}`)}
                      >
                        <TableCell>
                          <Typography variant="body2" fontWeight={600}>
                            {run.course_name || 'Curso'}
                          </Typography>
                          <Typography variant="caption" color="text.secondary">
                            {run.sence_code ? `SENCE ${run.sence_code}` : 'Sin Código SENCE'}
                            {run.client_company ? ` · ${run.client_company}` : ''}
                          </Typography>
                        </TableCell>
                        <TableCell>
                          {run.modality ? (
                            <Chip size="small" variant="outlined" label={MODALITY_LABELS[run.modality]} />
                          ) : (
                            '—'
                          )}
                        </TableCell>
                        <TableCell>
                          <Typography variant="body2">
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
                        <TableCell sx={{ minWidth: 140 }}>
                          <Stack spacing={0.5}>
                            <Typography variant="caption" fontWeight={600}>
                              {done}/{total} evidencias
                            </Typography>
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
                              onClick={() => navigate(`/cursos/${run.id}`)}
                            >
                              <FolderOpenIcon fontSize="small" />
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
        </>
      )}

      {tab === 1 && (
        <>
          {coursesQuery.isLoading && <LinearProgress />}
          {coursesQuery.isError && (
            <Alert severity="error">
              Error al cargar el catálogo: {getErrorMessage(coursesQuery.error)}
            </Alert>
          )}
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
                {!coursesQuery.isLoading && courses.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={6} align="center" sx={{ py: 4 }}>
                      <Typography variant="body2" color="text.secondary">
                        No hay cursos en el catálogo aún.
                      </Typography>
                    </TableCell>
                  </TableRow>
                ) : (
                  courses.map((course) => (
                    <TableRow key={course.id} hover>
                      <TableCell>
                        <Typography variant="body2" fontWeight={600}>
                          {course.name}
                        </Typography>
                      </TableCell>
                      <TableCell>{course.sence_code || '—'}</TableCell>
                      <TableCell>
                        <Chip
                          size="small"
                          variant="outlined"
                          label={MODALITY_LABELS[course.modality]}
                        />
                      </TableCell>
                      <TableCell>{course.duration_hours} hrs</TableCell>
                      <TableCell>
                        <Switch
                          size="small"
                          checked={course.active}
                          onChange={() => toggleCourseActiveMutation.mutate(course)}
                        />
                      </TableCell>
                      <TableCell align="right">
                        <Tooltip title="Editar curso">
                          <IconButton size="small" onClick={() => openEditCourse(course)}>
                            <EditIcon fontSize="small" />
                          </IconButton>
                        </Tooltip>
                      </TableCell>
                    </TableRow>
                  ))
                )}
              </TableBody>
            </Table>
          </TableContainer>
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
                {relators.map((r) => (
                  <MenuItem key={r.id} value={r.id}>
                    {r.full_name} ({r.status === 'habilitado' ? 'Habilitado' : 'Atención: ' + r.status})
                  </MenuItem>
                ))}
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
