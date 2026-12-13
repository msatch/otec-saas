import { useRef, useState } from 'react';
import { useTenant } from '@/app/TenantContext';
import { useLocation, useNavigate, useParams } from 'react-router-dom';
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
  Typography,
} from '@mui/material';
import ArrowBackIcon from '@mui/icons-material/ArrowBack';
import CheckCircleIcon from '@mui/icons-material/CheckCircle';
import RadioButtonUncheckedIcon from '@mui/icons-material/RadioButtonUnchecked';
import UploadFileOutlinedIcon from '@mui/icons-material/UploadFileOutlined';
import GroupAddOutlinedIcon from '@mui/icons-material/GroupAddOutlined';
import QrCode2Icon from '@mui/icons-material/QrCode2';
import WorkspacePremiumOutlinedIcon from '@mui/icons-material/WorkspacePremiumOutlined';
import LockOutlinedIcon from '@mui/icons-material/LockOutlined';
import PeopleOutlineIcon from '@mui/icons-material/PeopleOutline';
import { api } from '@/api/endpoints';
import { ApiError, getTenant } from '@/api/client';
import { QrCodeBox } from '@/components/QrCodeBox';
import { UpgradePlanDialog } from '@/features/billing/UpgradePlanDialog';
import type { DiplomaPayload, Participant, SurveyLinksResult } from '@/domain/nch2728';
import { COURSE_RUN_STATUS_DISPLAY } from '@/domain/statusLabels';
import { PageHeader } from '@/components/ui/PageHeader';
import { TableEmptyRow } from '@/components/ui/EmptyState';
import { SectionSkeleton, TableSkeleton } from '@/components/ui/LoadingSkeleton';
import { monoSx, tabularSx } from '@/theme/tokens';
import { BulkParticipantsDialog } from './BulkParticipantsDialog';
import { DiplomaPrintDialog } from './DiplomaPrintDialog';

function getErrorMessage(err: unknown): string {
  if (err instanceof ApiError) return err.message;
  if (err instanceof Error) return err.message;
  return 'Ocurrió un error al procesar la solicitud.';
}

export function CourseRunDetailPage() {
  const { runId = '' } = useParams<{ runId: string }>();
  const { activeOrganizationId } = useTenant();
  return <CourseFolder key={[activeOrganizationId, runId].join('/')} runId={runId} />;
}

type UploadKind = 'attendance' | 'grades' | 'syllabus';

function CourseFolder({ runId }: { runId: string }) {
  const { activeOrganizationId, activeOrganization, isLoadingOrganizations } = useTenant();
  const readOnly = isLoadingOrganizations || activeOrganization?.role === 'consultant';
  const navigate = useNavigate();
  const back = '/cursos' + useLocation().search;
  const [confirmClose, setConfirmClose] = useState(false);
  const [review, setReview] = useState<'course' | 'relator' | null>(null);
  const [relatorId, setRelatorId] = useState('');
  const participantsRef = useRef<HTMLDivElement>(null);
  const syllabusRef = useRef<HTMLInputElement>(null);
  const queryClient = useQueryClient();

  const [bulkOpen, setBulkOpen] = useState(false);
  const [diplomas, setDiplomas] = useState<DiplomaPayload[]>([]);
  const [diplomaDialogOpen, setDiplomaDialogOpen] = useState(false);
  const [surveyLinks, setSurveyLinks] = useState<SurveyLinksResult | null>(null);
  const [surveyDialogOpen, setSurveyDialogOpen] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [upgradeModalReason, setUpgradeModalReason] = useState<string | null>(null);
  const [uploadingKind, setUploadingKind] = useState<UploadKind | null>(null);

  const attendanceInputRef = useRef<HTMLInputElement | null>(null);
  const gradesInputRef = useRef<HTMLInputElement | null>(null);

  const detailQuery = useQuery({
    queryKey: ['course-run', runId, activeOrganizationId],
    refetchOnMount: 'always',
    queryFn: () => api.getCourseRun(runId),
    enabled: Boolean(runId),
  });

  const participantsQuery = useQuery({
    queryKey: ['course-run-participants', runId, activeOrganizationId],
    refetchOnMount: 'always',
    queryFn: () => api.listParticipants(runId, { limit: 200 }),
    enabled: Boolean(runId),
  });

  const invalidateAll = () => {
    void queryClient.invalidateQueries({ queryKey: ['course-run', runId] });
    void queryClient.invalidateQueries({ queryKey: ['course-run-participants', runId] });
    void queryClient.invalidateQueries({ queryKey: ['course-runs'] });
    void queryClient.invalidateQueries({ queryKey: ['readiness'] });
    void queryClient.invalidateQueries({ queryKey: ['kpis-summary'] });
  };

  const relatorsQuery = useQuery({
    queryKey: ['relators', activeOrganizationId],
    queryFn: () => api.listRelators(),
    enabled: review === 'relator' && !readOnly,
    select: ({ data }) => data.filter((person) => person.status === 'habilitado'),
  });
  const assignRelator = useMutation({
    mutationFn: (id: string) => api.updateCourseRun(runId, { relator_id: id }),
    onSuccess: () => {
      setReview(null);
      setActionError(null);
      invalidateAll();
    },
  });

  const updateParticipantMutation = useMutation({
    mutationFn: ({
      participantId,
      body,
    }: {
      participantId: string;
      body: {
        final_grade?: number | null;
        attendance_pct?: number | null;
        passed?: boolean | null;
      };
    }) => api.updateParticipant(runId, participantId, body),
    onSuccess: () => invalidateAll(),
    onError: (err) => setActionError(getErrorMessage(err)),
  });

  const handleWriteError = (err: unknown) => {
    if (
      err instanceof ApiError &&
      (err.status === 402 || err.code === 'PLAN_LIMIT_EXCEEDED' || err.code === 'TRIAL_EXPIRED')
    ) {
      setUpgradeModalReason(err.message);
      setActionError(err.message);
      return;
    }
    setActionError(getErrorMessage(err));
  };

  const closeRunMutation = useMutation({
    mutationFn: () => api.closeCourseRun(runId),
    onSuccess: () => {
      setActionError(null);
      invalidateAll();
    },
    onError: handleWriteError,
  });

  const issueDiplomasMutation = useMutation({
    mutationFn: () => api.issueDiplomas(runId),
    onSuccess: (list) => {
      setActionError(null);
      setDiplomas(list);
      setDiplomaDialogOpen(true);
      invalidateAll();
    },
    onError: handleWriteError,
  });

  const surveyLinksMutation = useMutation({
    mutationFn: () => api.generateSurveyLinks(runId),
    onSuccess: (links) => {
      setActionError(null);
      setSurveyLinks(links);
      setSurveyDialogOpen(true);
    },
    onError: handleWriteError,
  });

  const handleEvidenceUpload = async (kind: UploadKind, file: File) => {
    setActionError(null);
    if (readOnly || !detailQuery.data) return;
    const courseId = detailQuery.data.course.id;
    const tenantAtStart = getTenant();
    setUploadingKind(kind);
    try {
      const presign = await api.presignEvidence({
        module: kind === 'syllabus' ? 'courses' : 'course-runs',
        entity_id: kind === 'syllabus' ? courseId : runId,
        filename: `${kind}-${file.name}`,
        content_type: file.type || 'application/pdf',
        operation: 'put',
      });
      if (getTenant() !== tenantAtStart) return;
      const putRes = await fetch(presign.url, {
        method: 'PUT',
        headers: { 'Content-Type': file.type || 'application/pdf' },
        body: file,
      });
      if (!putRes.ok) {
        throw new Error('No se pudo subir el archivo de respaldo a S3.');
      }
      if (getTenant() !== tenantAtStart) return;
      if (kind === 'syllabus') {
        await api.updateCourse(courseId, { syllabus_key: presign.key });
        void queryClient.invalidateQueries({ queryKey: ['courses'] });
        void queryClient.invalidateQueries({ queryKey: ['course-run'] });
      } else {
        await api.updateCourseRun(
          runId,
          kind === 'attendance' ? { attendance_key: presign.key } : { grades_key: presign.key },
        );
      }
      invalidateAll();
    } catch (err) {
      setActionError(getErrorMessage(err));
    } finally {
      setUploadingKind(null);
    }
  };

  if (detailQuery.isLoading) {
    return (
      <Stack spacing={3}>
        <SectionSkeleton lines={3} />
        <TableSkeleton rows={4} />
      </Stack>
    );
  }

  if (detailQuery.isError || !detailQuery.data) {
    return (
      <Stack spacing={2}>
        <Box>
          <Button size="small" startIcon={<ArrowBackIcon />} onClick={() => navigate(back)}>
            Volver a Cursos
          </Button>
        </Box>
        <Alert severity="error">
          No se pudo cargar la Carpeta del Curso: {getErrorMessage(detailQuery.error)}
        </Alert>
      </Stack>
    );
  }

  const { course_run: run, course, relator, relator_warning, checklist } = detailQuery.data;
  const participants: Participant[] = participantsQuery.data?.data ?? [];
  const diplomaCount =
    detailQuery.data.diploma_count ?? participants.filter((p) => p.diploma_code).length;
  const statusInfo = COURSE_RUN_STATUS_DISPLAY[run.status] ?? {
    label: run.status,
    color: 'default' as const,
  };

  const checklistItems = [
    {
      key: 'syllabus_linked',
      label: 'Diseño instruccional vinculado',
      done: checklist.syllabus_linked,
      action: (
        <Button size="small" onClick={() => setReview('course')}>
          Revisar diseño
        </Button>
      ),
    },
    {
      key: 'relator_habilitado',
      label: relator ? 'Relator: ' + relator.full_name : 'Falta asignar un Relator habilitado',
      done: checklist.relator_habilitado,
      action: (
        <Button
          size="small"
          onClick={() => {
            setRelatorId('');
            assignRelator.reset();
            setReview('relator');
          }}
        >
          Revisar Relator
        </Button>
      ),
    },
    {
      key: 'attendance_attached',
      label: 'Respaldo de asistencia adjunto (LCE / SIRA)',
      done: checklist.attendance_attached,
      action: (
        <Button
          size="small"
          disabled={!!uploadingKind}
          onClick={() => attendanceInputRef.current?.click()}
        >
          {uploadingKind === 'attendance' ? 'Subiendo asistencia…' : 'Adjuntar asistencia'}
        </Button>
      ),
    },
    {
      key: 'grades_recorded',
      label: 'Registro de evaluaciones y notas finales',
      done: checklist.grades_recorded,
      action: (
        <Button
          size="small"
          disabled={!!uploadingKind}
          onClick={() => gradesInputRef.current?.click()}
        >
          {uploadingKind === 'grades' ? 'Subiendo notas…' : 'Adjuntar notas'}
        </Button>
      ),
    },
    {
      key: 'surveys_collected',
      label: checklist.surveys_collected
        ? 'Encuestas de satisfacción recolectadas'
        : 'Falta una respuesta de participante',
      done: checklist.surveys_collected,
      action: (
        <Button
          size="small"
          disabled={surveyLinksMutation.isPending}
          onClick={() => surveyLinksMutation.mutate()}
        >
          Mostrar QR
        </Button>
      ),
    },
    {
      key: 'diplomas_issued',
      label: 'Diplomas / certificados emitidos',
      done: checklist.diplomas_issued,
      action: (
        <Button size="small" onClick={() => participantsRef.current?.focus()}>
          Revisar aprobados
        </Button>
      ),
    },
  ];
  const completedCount = checklistItems.filter((i) => i.done).length;

  return (
    <Stack spacing={3}>
      <PageHeader
        leading={
          <Button
            size="small"
            variant="text"
            startIcon={<ArrowBackIcon />}
            onClick={() => navigate(back)}
            sx={{ px: 0.5, ml: -0.5 }}
          >
            Volver a Cursos
          </Button>
        }
        title={`Carpeta del Curso: ${course.name}`}
        clauseTag={statusInfo.label}
        subtitle={
          <>
            {course.sence_code ? (
              <>
                Código SENCE:{' '}
                <Typography component="span" variant="body2" sx={monoSx}>
                  {course.sence_code}
                </Typography>
                {' · '}
              </>
            ) : null}
            {course.duration_hours} hrs · {run.starts_on}
            {run.ends_on ? ` al ${run.ends_on}` : ''}
            {run.client_company ? ` · Cliente: ${run.client_company}` : ''}
            {run.otic_name ? ` · OTIC: ${run.otic_name}` : ''}
          </>
        }
        actions={
          !readOnly && (
            <>
              <Button
                variant="outlined"
                size="small"
                startIcon={<QrCode2Icon />}
                disabled={surveyLinksMutation.isPending}
                onClick={() => surveyLinksMutation.mutate()}
              >
                QR Encuestas
              </Button>
              <Button
                variant="contained"
                size="small"
                color="primary"
                startIcon={<WorkspacePremiumOutlinedIcon />}
                disabled={issueDiplomasMutation.isPending}
                onClick={() => issueDiplomasMutation.mutate()}
              >
                {issueDiplomasMutation.isPending ? 'Emitiendo…' : 'Emitir Diplomas'}
              </Button>
              {run.status !== 'closed' && (
                <Button
                  variant="outlined"
                  size="small"
                  color="success"
                  startIcon={<LockOutlinedIcon />}
                  disabled={closeRunMutation.isPending}
                  onClick={() =>
                    completedCount === 6 ? closeRunMutation.mutate() : setConfirmClose(true)
                  }
                >
                  Cerrar Curso
                </Button>
              )}
            </>
          )
        }
      />

      {readOnly && (
        <Alert severity="info">
          Solo lectura. El equipo de la OTEC puede completar los respaldos pendientes.
        </Alert>
      )}
      <Dialog open={confirmClose} onClose={() => setConfirmClose(false)}>
        <DialogTitle>Cerrar ejecución con respaldos pendientes</DialogTitle>
        <DialogContent>
          {completedCount === 5
            ? 'Queda 1 respaldo pendiente.'
            : `Quedan ${6 - completedCount} respaldos pendientes.`}{' '}
          Puedes cerrar la ejecución y revisar la carpeta después.
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setConfirmClose(false)}>Revisar carpeta</Button>
          <Button
            disabled={readOnly || closeRunMutation.isPending}
            onClick={() => {
              setConfirmClose(false);
              closeRunMutation.mutate();
            }}
          >
            Cerrar ejecución
          </Button>
        </DialogActions>
      </Dialog>
      <Dialog open={review !== null} onClose={() => setReview(null)}>
        <DialogTitle>{review === 'course' ? course.name : 'Relator de la ejecución'}</DialogTitle>
        <DialogContent>
          {review === 'course' ? (
            <Stack spacing={1}>
              <Typography>{course.objectives ?? 'Sin objetivos registrados'}</Typography>
              <Typography>
                {course.evaluation_method ?? 'Sin método de evaluación registrado'}
              </Typography>
              <Typography>El diseño se vincula a todas las ejecuciones de este curso.</Typography>
              <Button
                disabled={readOnly || !!uploadingKind}
                onClick={() => syllabusRef.current?.click()}
              >
                Adjuntar diseño instruccional
              </Button>
            </Stack>
          ) : (
            <Stack spacing={2} sx={{ pt: 1 }}>
              {relator && (
                <Typography>
                  {relator.full_name} · {relator_warning?.message ?? relator.status}
                </Typography>
              )}
              {relatorsQuery.isLoading ? (
                <LinearProgress />
              ) : relatorsQuery.isError ? (
                <Alert
                  severity="error"
                  action={<Button onClick={() => void relatorsQuery.refetch()}>Reintentar</Button>}
                >
                  No se pudo cargar la lista de relatores.
                </Alert>
              ) : !relatorsQuery.data?.length ? (
                <Alert severity="info">
                  No hay relatores habilitados. Revisa sus antecedentes en Relatores.
                </Alert>
              ) : (
                <>
                  <TextField
                    select
                    SelectProps={{ native: true }}
                    InputLabelProps={{ shrink: true }}
                    label="Relator habilitado"
                    value={relatorId}
                    onChange={(event) => setRelatorId(event.target.value)}
                    disabled={assignRelator.isPending}
                  >
                    <option value="">Selecciona un Relator</option>
                    {relatorsQuery.data.map((person) => (
                      <option key={person.id} value={person.id}>
                        {person.full_name} · {person.rut}
                      </option>
                    ))}
                  </TextField>
                  {assignRelator.isError && (
                    <Alert severity="error">{getErrorMessage(assignRelator.error)}</Alert>
                  )}
                  <Button
                    variant="contained"
                    disabled={
                      readOnly ||
                      assignRelator.isPending ||
                      !relatorsQuery.data.some((r) => r.id === relatorId)
                    }
                    onClick={() => assignRelator.mutate(relatorId)}
                  >
                    Asignar Relator
                  </Button>
                </>
              )}
            </Stack>
          )}
        </DialogContent>
        <DialogActions>
          {review === 'relator' && (
            <Button onClick={() => navigate('/relatores')}>Ver Relatores</Button>
          )}
          <Button onClick={() => setReview(null)}>Volver a la carpeta</Button>
        </DialogActions>
      </Dialog>
      <input
        hidden
        type="file"
        ref={syllabusRef}
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file) {
            setReview(null);
            void handleEvidenceUpload('syllabus', file);
          }
          e.target.value = '';
        }}
      />
      {actionError && (
        <Alert severity="error" onClose={() => setActionError(null)}>
          {actionError}
        </Alert>
      )}

      {relator_warning && (
        <Alert severity="warning">
          <strong>Alerta de Competencia (Cláusula 7):</strong> {relator_warning.message}
          {relator ? ` (Relator: ${relator.full_name})` : ''}
        </Alert>
      )}

      {/* 6-Item Clause 8 Checklist Card */}
      <Paper variant="outlined" sx={{ p: { xs: 2.5, sm: 3 } }}>
        <Stack spacing={2}>
          <Stack direction="row" justifyContent="space-between" alignItems="center">
            <Typography variant="h6">Checklist Cláusula 8 (Evidencias de Ejecución)</Typography>
            <Chip
              size="small"
              color={completedCount === 6 ? 'success' : 'warning'}
              label={`${completedCount}/6 completadas`}
            />
          </Stack>
          <LinearProgress
            variant="determinate"
            value={Math.round((completedCount / 6) * 100)}
            color={completedCount === 6 ? 'success' : 'primary'}
          />
          <Box
            sx={{
              display: 'grid',
              gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr' },
              gap: 1.5,
              pt: 0.5,
            }}
          >
            {checklistItems.map((item) => (
              <Stack key={item.key} direction="row" spacing={1.25} alignItems="center">
                {item.done ? (
                  <CheckCircleIcon color="success" fontSize="small" />
                ) : (
                  <RadioButtonUncheckedIcon color="warning" fontSize="small" />
                )}
                <Box>
                  <Typography
                    variant="body2"
                    color={item.done ? 'text.primary' : 'text.secondary'}
                    fontWeight={item.done ? 500 : 400}
                  >
                    {item.label}
                  </Typography>
                  {item.key === 'surveys_collected' && (
                    <>
                      <Typography variant="caption" display="block">
                        Respuestas de participantes: {detailQuery.data.survey_response_count}
                      </Typography>
                      <Button
                        size="small"
                        disabled={detailQuery.isFetching}
                        onClick={invalidateAll}
                      >
                        Actualizar respuestas
                      </Button>
                    </>
                  )}
                  {item.key === 'diplomas_issued' && (
                    <Typography variant="caption" display="block">
                      Diplomas emitidos: {diplomaCount}
                      {!item.done && diplomaCount > 0 && (
                        <Box component="span" display="block">
                          Ningún diploma corresponde a una aprobación registrada. Revisa la nómina.
                        </Box>
                      )}
                    </Typography>
                  )}
                  {!readOnly && !item.done && item.action}
                </Box>
              </Stack>
            ))}
          </Box>

          <Divider />

          {!readOnly && (
            <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5}>
              <input
                ref={attendanceInputRef}
                type="file"
                hidden
                accept=".pdf,.xlsx,.xls,.csv,.png,.jpg,.jpeg"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) void handleEvidenceUpload('attendance', file);
                  e.target.value = '';
                }}
              />
              {checklist.attendance_attached && (
                <Button
                  size="small"
                  variant="outlined"
                  startIcon={<UploadFileOutlinedIcon />}
                  disabled={uploadingKind !== null}
                  onClick={() => attendanceInputRef.current?.click()}
                >
                  {uploadingKind === 'attendance'
                    ? 'Subiendo asistencia…'
                    : run.attendance_key
                      ? 'Reemplazar Asistencia (LCE/SIRA)'
                      : 'Adjuntar Asistencia (LCE/SIRA)'}
                </Button>
              )}

              <input
                ref={gradesInputRef}
                type="file"
                hidden
                accept=".pdf,.xlsx,.xls,.csv,.png,.jpg,.jpeg"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) void handleEvidenceUpload('grades', file);
                  e.target.value = '';
                }}
              />
              {checklist.grades_recorded && (
                <Button
                  size="small"
                  variant="outlined"
                  startIcon={<UploadFileOutlinedIcon />}
                  disabled={uploadingKind !== null}
                  onClick={() => gradesInputRef.current?.click()}
                >
                  {uploadingKind === 'grades'
                    ? 'Subiendo notas…'
                    : run.grades_key
                      ? 'Reemplazar Planilla de Notas'
                      : 'Adjuntar Planilla de Notas'}
                </Button>
              )}
            </Stack>
          )}
        </Stack>
      </Paper>

      {/* Participants Table */}
      <Paper ref={participantsRef} tabIndex={-1} variant="outlined" sx={{ overflow: 'hidden' }}>
        <Stack
          direction={{ xs: 'column', sm: 'row' }}
          justifyContent="space-between"
          alignItems={{ xs: 'flex-start', sm: 'center' }}
          spacing={1.5}
          sx={{ px: { xs: 2.5, sm: 3 }, py: 2 }}
        >
          <Box>
            <Typography variant="h6">Nómina de Participantes ({participants.length})</Typography>
            <Typography variant="caption" color="text.secondary">
              El botón Emitir Diplomas incluye a quienes estén aprobados. Sin decisión registrada,
              se exige al menos 75 % de asistencia y nota mínima 4,0 si hay nota.
            </Typography>
          </Box>
          <Button
            size="small"
            variant="contained"
            startIcon={<GroupAddOutlinedIcon />}
            disabled={readOnly}
            onClick={() => setBulkOpen(true)}
          >
            Importar CSV / Pegar Nómina
          </Button>
        </Stack>

        <Divider />

        {participantsQuery.isLoading && <LinearProgress />}

        <TableContainer>
          <Table size="small">
            <TableHead>
              <TableRow>
                <TableCell>Nombre</TableCell>
                <TableCell>RUT</TableCell>
                <TableCell>Asistencia (%)</TableCell>
                <TableCell>Nota Final</TableCell>
                <TableCell>Aprobado</TableCell>
                <TableCell>Diploma</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {participants.length === 0 ? (
                <TableEmptyRow
                  colSpan={6}
                  icon={<PeopleOutlineIcon fontSize="small" />}
                  title="Sin participantes cargados en esta ejecución"
                  description="Usa «Importar CSV / Pegar Nómina» arriba para cargar alumnos desde Excel con validación automática de RUT chileno (módulo 11)."
                />
              ) : (
                participants.map((p) => (
                  <TableRow key={p.id} hover>
                    <TableCell>
                      <Typography variant="body2" fontWeight={500}>
                        {p.full_name}
                      </Typography>
                      {p.email && (
                        <Typography variant="caption" color="text.secondary">
                          {p.email}
                        </Typography>
                      )}
                    </TableCell>
                    <TableCell sx={monoSx}>{p.rut}</TableCell>
                    <TableCell sx={{ width: 130 }}>
                      <TextField
                        disabled={readOnly}
                        size="small"
                        type="number"
                        defaultValue={p.attendance_pct ?? ''}
                        inputProps={{
                          min: 0,
                          max: 100,
                          step: 1,
                          'aria-label': `Asistencia de ${p.full_name}`,
                        }}
                        sx={tabularSx}
                        onBlur={(e) => {
                          const val = e.target.value === '' ? null : Number(e.target.value);
                          if (val !== (p.attendance_pct ?? null)) {
                            updateParticipantMutation.mutate({
                              participantId: p.id,
                              body: { attendance_pct: val },
                            });
                          }
                        }}
                      />
                    </TableCell>
                    <TableCell sx={{ width: 120 }}>
                      <TextField
                        disabled={readOnly}
                        size="small"
                        type="number"
                        defaultValue={p.final_grade ?? ''}
                        inputProps={{
                          min: 1,
                          max: 7,
                          step: 0.1,
                          'aria-label': `Nota final de ${p.full_name}`,
                        }}
                        sx={tabularSx}
                        onBlur={(e) => {
                          const val = e.target.value === '' ? null : Number(e.target.value);
                          if (val !== (p.final_grade ?? null)) {
                            updateParticipantMutation.mutate({
                              participantId: p.id,
                              body: { final_grade: val },
                            });
                          }
                        }}
                      />
                    </TableCell>
                    <TableCell>
                      <Checkbox
                        disabled={readOnly}
                        size="small"
                        indeterminate={p.passed == null}
                        checked={Boolean(p.passed)}
                        inputProps={{
                          'aria-label': `Aprobado ${p.full_name}`,
                        }}
                        onChange={(e) =>
                          updateParticipantMutation.mutate({
                            participantId: p.id,
                            body: { passed: e.target.checked },
                          })
                        }
                      />
                    </TableCell>
                    <TableCell>
                      {p.diploma_code ? (
                        <Chip size="small" color="success" label={p.diploma_code} sx={monoSx} />
                      ) : (
                        <Typography variant="caption" color="text.secondary">
                          Pendiente
                        </Typography>
                      )}
                    </TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
        </TableContainer>
      </Paper>

      <BulkParticipantsDialog open={bulkOpen} runId={runId} onClose={() => setBulkOpen(false)} />

      <DiplomaPrintDialog
        open={diplomaDialogOpen}
        diplomas={diplomas}
        onClose={() => setDiplomaDialogOpen(false)}
      />

      <UpgradePlanDialog
        open={Boolean(upgradeModalReason)}
        onClose={() => setUpgradeModalReason(null)}
        reasonMessage={upgradeModalReason}
      />

      {/* Survey Links QR Dialog */}
      <Dialog
        open={surveyDialogOpen}
        onClose={() => setSurveyDialogOpen(false)}
        maxWidth="sm"
        fullWidth
      >
        <DialogTitle>Enlaces y Códigos QR de Encuestas de Satisfacción</DialogTitle>
        <DialogContent dividers>
          {surveyLinks ? (
            <Stack
              direction={{ xs: 'column', sm: 'row' }}
              spacing={3}
              justifyContent="space-around"
              py={1}
            >
              <QrCodeBox
                value={
                  surveyLinks.participant_survey_url.startsWith('http')
                    ? surveyLinks.participant_survey_url
                    : `${window.location.origin}${surveyLinks.participant_survey_url}`
                }
                label="Encuesta Participantes"
              />
              <QrCodeBox
                value={
                  surveyLinks.client_survey_url.startsWith('http')
                    ? surveyLinks.client_survey_url
                    : `${window.location.origin}${surveyLinks.client_survey_url}`
                }
                label="Encuesta Empresa Cliente"
              />
            </Stack>
          ) : (
            <LinearProgress />
          )}
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setSurveyDialogOpen(false)}>Cerrar</Button>
        </DialogActions>
      </Dialog>
    </Stack>
  );
}
