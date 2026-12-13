import { missingEvidence } from '@/features/courses/evidence';
import { useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import { useMutation, useQuery } from '@tanstack/react-query';
import {
  Alert,
  Box,
  Button,
  Chip,
  Dialog,
  DialogTitle,
  DialogContent,
  DialogActions,
  Divider,
  Paper,
  Stack,
  Tab,
  Tabs,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  TextField,
  Typography,
} from '@mui/material';
import LockOpenOutlinedIcon from '@mui/icons-material/LockOpenOutlined';
import FactCheckOutlinedIcon from '@mui/icons-material/FactCheckOutlined';
import { ApiError } from '@/api/client';
import { api } from '@/api/endpoints';
import { CLAUSE_LABELS, type AuditRoomBundle } from '@/domain/nch2728';
import {
  CAPA_ORIGIN_DISPLAY,
  CAPA_STATUS_DISPLAY,
  COURSE_RUN_STATUS_DISPLAY,
  INTERNAL_AUDIT_STATUS_DISPLAY,
  RELATOR_STATUS_DISPLAY,
  SGC_DOC_STATUS_DISPLAY,
  SUPPLIER_RENEWAL_DISPLAY,
  TRAFFIC_LIGHT_DISPLAY,
} from '@/domain/statusLabels';
import { TableEmptyRow } from '@/components/ui/EmptyState';
import { SectionSkeleton } from '@/components/ui/LoadingSkeleton';
import { monoSx, tabularSx, tokens } from '@/theme/tokens';

export function AuditRoomPage() {
  const { shareToken = '' } = useParams<{ shareToken: string }>();

  return <RoomSession key={shareToken} shareToken={shareToken} />;
}

function RoomSession({ shareToken }: { shareToken: string }) {
  const [selectedRun, setSelectedRun] = useState<string | null>(null);
  const [expired, setExpired] = useState(false);
  const [pin, setPin] = useState('');
  const [bundle, setBundle] = useState<AuditRoomBundle | null>(null);
  const [pinError, setPinError] = useState<string | null>(null);
  const [tab, setTab] = useState(0);

  const infoQuery = useQuery({
    queryKey: ['public-audit-room', shareToken],
    queryFn: () => api.publicGetAuditRoom(shareToken),
    enabled: Boolean(shareToken),
    retry: false,
    gcTime: 0,
    refetchOnWindowFocus: 'always',
    refetchInterval: (query) =>
      bundle && !expired && query.state.status !== 'error' ? 60_000 : false,
  });

  const unlockMutation = useMutation({
    mutationFn: () => api.publicUnlockAuditRoom(shareToken, { pin: pin.trim() }),
    onSuccess: (data) => {
      setPin('');
      setBundle(data);
      setPinError(null);
    },
    onError: (err: unknown) => {
      if (err instanceof ApiError) {
        if (err.status === 429 || err.code === 'RATE_LIMITED') {
          setPinError(
            'Demasiados intentos fallidos (429 RATE_LIMITED). Espera 15 minutos antes de volver a intentar.',
          );
          return;
        }
        if (err.status === 403 || err.code === 'INVALID_PIN') {
          setPinError('PIN incorrecto (403 INVALID_PIN). Verifica los 6 dígitos con el OTEC.');
          return;
        }
      }
      setPinError('No se pudo desbloquear la Sala de Auditoría.');
    },
  });

  const info = infoQuery.data;

  const revoked = infoQuery.error instanceof ApiError && infoQuery.error.status === 410;
  const expiresAt = Date.parse(info?.expires_at ?? '');
  useEffect(() => {
    if (revoked) {
      setBundle(null);
      setExpired(true);
      return;
    }
    if (!info) return;
    let timer: number;
    function checkExpiry() {
      const remaining = expiresAt - Date.now();
      if (!(remaining > 0)) {
        setExpired(true);
        setBundle(null);
      } else {
        timer = window.setTimeout(checkExpiry, Math.min(remaining, 2147483647));
      }
    }
    checkExpiry();
    return () => window.clearTimeout(timer);
  }, [info, expiresAt, revoked]);

  const handleUnlock = (e: React.FormEvent) => {
    e.preventDefault();
    if (!/^\d{6}$/.test(pin)) {
      setPinError('El PIN debe tener exactamente 6 dígitos numéricos.');
      return;
    }
    setPinError(null);
    unlockMutation.mutate();
  };

  if (infoQuery.isLoading) {
    return (
      <Box maxWidth={520} mx="auto" sx={{ py: 3 }}>
        <SectionSkeleton lines={3} />
      </Box>
    );
  }

  if (infoQuery.isError || !info || expired || !(expiresAt > Date.now())) {
    return (
      <Box maxWidth={520} mx="auto" sx={{ py: 3 }}>
        <Alert severity="error">
          Esta Sala de Auditoría no existe, ha expirado o fue revocada por el OTEC.
        </Alert>
      </Box>
    );
  }

  if (!bundle) {
    return (
      <Box maxWidth={440} mx="auto" sx={{ py: 3 }}>
        <Paper variant="outlined" sx={{ p: { xs: 3, sm: 3.5 } }}>
          <Box component="form" onSubmit={handleUnlock}>
            <Stack spacing={2.5}>
              <Box>
                <Stack
                  direction="row"
                  justifyContent="space-between"
                  alignItems="flex-start"
                  spacing={1}
                >
                  <Typography variant="h5" component="h1">
                    {info.otec_legal_name}
                  </Typography>
                  <Chip size="small" color="info" label="Solo Lectura" sx={{ flexShrink: 0 }} />
                </Stack>
                <Typography variant="body2" color="text.secondary" sx={{ mt: 0.75 }}>
                  Sala de Auditoría · {info.auditor_label} · Ciclo {info.cycle_year}
                </Typography>
                <Typography
                  variant="caption"
                  color="text.secondary"
                  display="block"
                  sx={{ ...tabularSx, mt: 0.25 }}
                >
                  Vigente hasta {new Date(info.expires_at).toLocaleDateString('es-CL')}
                </Typography>
              </Box>

              <Divider />

              {pinError && <Alert severity="error">{pinError}</Alert>}

              <TextField
                label="PIN de acceso (6 dígitos)"
                type="password"
                value={pin}
                onChange={(e) => setPin(e.target.value.replace(/\D/g, '').slice(0, 6))}
                inputProps={{ inputMode: 'numeric', maxLength: 6 }}
                InputProps={{
                  sx: { ...monoSx, letterSpacing: '0.2em', fontSize: '1.0625rem' },
                }}
                autoFocus
                fullWidth
                required
              />

              <Button
                type="submit"
                variant="contained"
                size="large"
                startIcon={<LockOpenOutlinedIcon />}
                disabled={unlockMutation.isPending || pin.length !== 6}
                fullWidth
              >
                {unlockMutation.isPending ? 'Verificando PIN…' : 'Ingresar a Sala de Auditoría'}
              </Button>
            </Stack>
          </Box>
        </Paper>
      </Box>
    );
  }

  return (
    <Stack spacing={3}>
      <Paper variant="outlined" sx={{ p: { xs: 2.5, sm: 3 } }}>
        <Stack
          direction={{ xs: 'column', sm: 'row' }}
          justifyContent="space-between"
          alignItems={{ xs: 'flex-start', sm: 'center' }}
          spacing={1.5}
        >
          <Box>
            <Stack direction="row" spacing={1.25} alignItems="center" flexWrap="wrap" useFlexGap>
              <Typography variant="h4" component="h1">
                {bundle.organization.legal_name}
              </Typography>
              <Chip
                size="small"
                variant="outlined"
                label={`RUT ${bundle.organization.rut}`}
                sx={monoSx}
              />
            </Stack>
            <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>
              Sala de Auditoría NCh 2728:2015 · {info.auditor_label} · Ciclo {info.cycle_year}
            </Typography>
          </Box>
          <Chip color="info" label="Portal Solo Lectura" />
        </Stack>
      </Paper>

      <Paper variant="outlined">
        <Tabs
          value={tab}
          onChange={(_, v: number) => setTab(v)}
          variant="scrollable"
          scrollButtons="auto"
        >
          <Tab label="Cl. 4–6 Lista Maestra" />
          <Tab label="Cl. 7 Relatores y Proveedores" />
          <Tab label="Cl. 8 Carpetas de Cursos" />
          <Tab label="Cl. 9 KPIs, Auditoría y Revisión" />
          <Tab label="Cl. 10 Mejora / CAPA" />
          <Tab label="Historial de Auditoría" />
        </Tabs>
      </Paper>

      {/* Tab 0: Clauses 4-6 SGC Documents */}
      {tab === 0 && (
        <TableContainer component={Paper} variant="outlined">
          <Table size="small">
            <TableHead>
              <TableRow>
                <TableCell>Código</TableCell>
                <TableCell>Título</TableCell>
                <TableCell>Cláusula</TableCell>
                <TableCell>Versión</TableCell>
                <TableCell>Estado</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {bundle.sgc_documents.length === 0 ? (
                <TableEmptyRow
                  colSpan={5}
                  icon={<FactCheckOutlinedIcon fontSize="small" />}
                  title="Sin documentos registrados en Lista Maestra"
                />
              ) : (
                bundle.sgc_documents.map((doc) => {
                  const st = SGC_DOC_STATUS_DISPLAY[doc.status] ?? {
                    label: doc.status,
                    color: 'default' as const,
                  };
                  return (
                    <TableRow key={doc.id} hover>
                      <TableCell sx={{ ...monoSx, fontWeight: 600 }}>{doc.code}</TableCell>
                      <TableCell>{doc.title}</TableCell>
                      <TableCell>Cl. {doc.clause}</TableCell>
                      <TableCell sx={monoSx}>v{doc.version}.0</TableCell>
                      <TableCell>
                        <Chip size="small" label={st.label} color={st.color} />
                      </TableCell>
                    </TableRow>
                  );
                })
              )}
            </TableBody>
          </Table>
        </TableContainer>
      )}

      {/* Tab 1: Clause 7 Relators & Suppliers */}
      {tab === 1 && (
        <Stack spacing={2.5}>
          <Paper variant="outlined" sx={{ overflow: 'hidden' }}>
            <Box sx={{ px: 2.5, py: 2 }}>
              <Typography variant="h6">Relatores ({bundle.relators.length})</Typography>
            </Box>
            <Divider />
            <TableContainer>
              <Table size="small">
                <TableHead>
                  <TableRow>
                    <TableCell>Nombre</TableCell>
                    <TableCell>RUT</TableCell>
                    <TableCell>Estado</TableCell>
                    <TableCell>Última evaluación</TableCell>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {bundle.relators.length === 0 ? (
                    <TableEmptyRow colSpan={4} title="Sin relatores registrados" />
                  ) : (
                    bundle.relators.map((r) => {
                      const st = RELATOR_STATUS_DISPLAY[r.status] ?? {
                        label: r.status,
                        color: 'warning' as const,
                      };
                      return (
                        <TableRow key={r.id} hover>
                          <TableCell sx={{ fontWeight: 500 }}>{r.full_name}</TableCell>
                          <TableCell sx={monoSx}>{r.rut}</TableCell>
                          <TableCell>
                            <Chip size="small" label={st.label} color={st.color} />
                          </TableCell>
                          <TableCell sx={tabularSx}>
                            {r.last_evaluated_at?.slice(0, 10) ?? '—'}
                          </TableCell>
                        </TableRow>
                      );
                    })
                  )}
                </TableBody>
              </Table>
            </TableContainer>
          </Paper>

          <Paper variant="outlined" sx={{ overflow: 'hidden' }}>
            <Box sx={{ px: 2.5, py: 2 }}>
              <Typography variant="h6">Proveedores Críticos ({bundle.suppliers.length})</Typography>
            </Box>
            <Divider />
            <TableContainer>
              <Table size="small">
                <TableHead>
                  <TableRow>
                    <TableCell>Proveedor</TableCell>
                    <TableCell>RUT</TableCell>
                    <TableCell>Crítico</TableCell>
                    <TableCell>Renovación</TableCell>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {bundle.suppliers.length === 0 ? (
                    <TableEmptyRow colSpan={4} title="Sin proveedores registrados" />
                  ) : (
                    bundle.suppliers.map((s) => {
                      const ren = s.renewal_status
                        ? SUPPLIER_RENEWAL_DISPLAY[s.renewal_status]
                        : null;
                      return (
                        <TableRow key={s.id} hover>
                          <TableCell sx={{ fontWeight: 500 }}>{s.name}</TableCell>
                          <TableCell sx={monoSx}>{s.rut}</TableCell>
                          <TableCell>{s.critical ? 'Sí' : 'No'}</TableCell>
                          <TableCell>
                            {ren ? <Chip size="small" label={ren.label} color={ren.color} /> : '—'}
                          </TableCell>
                        </TableRow>
                      );
                    })
                  )}
                </TableBody>
              </Table>
            </TableContainer>
          </Paper>
        </Stack>
      )}

      <CourseEvidenceDialog
        detail={bundle.course_runs.find((item) => item.course_run.id === selectedRun)}
        close={() => setSelectedRun(null)}
      />
      {/* Tab 2: Clause 8 Course Runs */}
      {tab === 2 && (
        <TableContainer component={Paper} variant="outlined">
          <Table size="small">
            <TableHead>
              <TableRow>
                <TableCell>Curso</TableCell>
                <TableCell>Fechas</TableCell>
                <TableCell>Relator</TableCell>
                <TableCell>Estado</TableCell>
                <TableCell>Checklist Cl. 8</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {bundle.course_runs.length === 0 ? (
                <TableEmptyRow colSpan={5} title="Sin ejecuciones registradas en el ciclo" />
              ) : (
                bundle.course_runs.map(({ course_run: run, course, relator, checklist }) => {
                  const st = COURSE_RUN_STATUS_DISPLAY[run.status] ?? {
                    label: run.status,
                    color: 'default' as const,
                  };
                  return (
                    <TableRow key={run.id} hover>
                      <TableCell sx={{ fontWeight: 500 }}>
                        {course.name}
                        {run.client_company && (
                          <Typography variant="caption" display="block">
                            {run.client_company}
                          </Typography>
                        )}
                      </TableCell>
                      <TableCell sx={tabularSx}>
                        {run.starts_on}
                        {run.ends_on ? ` al ${run.ends_on}` : ''}
                      </TableCell>
                      <TableCell>{relator?.full_name ?? '—'}</TableCell>
                      <TableCell>
                        <Chip size="small" label={st.label} color={st.color} />
                      </TableCell>
                      <TableCell sx={tabularSx}>
                        <Typography variant="body2">
                          {checklist.completed_count}/{checklist.total_count}
                        </Typography>
                        <Typography variant="caption" display="block">
                          {missingEvidence(checklist)}
                        </Typography>
                        <Button
                          size="small"
                          aria-label={'Revisar respaldos de ' + course.name + ' · ' + run.starts_on}
                          onClick={() => setSelectedRun(run.id)}
                        >
                          Revisar respaldos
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

      {/* Tab 3: Clause 9 KPIs, Internal Audits & Management Reviews */}
      {tab === 3 && (
        <Stack spacing={2.5}>
          <Paper variant="outlined" sx={{ overflow: 'hidden' }}>
            <Box sx={{ px: 2.5, py: 2 }}>
              <Typography variant="h6">
                Indicadores de Calidad ({bundle.kpi_summary.year})
              </Typography>
            </Box>
            <Divider />
            {bundle.kpi_summary.kpis.length === 0 ? (
              <Box sx={{ p: 2.5 }}>
                <Typography variant="body2" color="text.secondary">
                  Sin indicadores configurados para este ciclo.
                </Typography>
              </Box>
            ) : (
              <Box
                sx={{
                  display: 'grid',
                  gridTemplateColumns: {
                    xs: '1fr',
                    sm: 'repeat(2, 1fr)',
                    md: `repeat(${Math.min(5, bundle.kpi_summary.kpis.length)}, 1fr)`,
                  },
                  gap: '1px',
                  bgcolor: tokens.colors.border,
                }}
              >
                {bundle.kpi_summary.kpis.map((k) => {
                  const meta = TRAFFIC_LIGHT_DISPLAY[k.status];
                  return (
                    <Box key={k.metric_key} sx={{ bgcolor: tokens.colors.surface, p: 2 }}>
                      <Typography variant="caption" color="text.secondary" display="block">
                        {k.name}
                      </Typography>
                      <Typography variant="h5" sx={{ ...tabularSx, my: 0.75, fontWeight: 700 }}>
                        {k.actual_value != null ? `${k.actual_value.toFixed(1)}%` : 'S/D'}
                      </Typography>
                      <Stack direction="row" justifyContent="space-between" alignItems="center">
                        <Typography variant="caption" color="text.secondary" sx={tabularSx}>
                          Meta {k.target_value}%
                        </Typography>
                        <Chip size="small" label={meta.kpiLabel} color={meta.color} />
                      </Stack>
                    </Box>
                  );
                })}
              </Box>
            )}
          </Paper>

          <Paper variant="outlined" sx={{ p: 2.5 }}>
            <Typography variant="h6" sx={{ mb: 1 }}>
              Auditorías Internas ({bundle.internal_audits.length})
            </Typography>
            {bundle.internal_audits.length === 0 ? (
              <Typography variant="body2" color="text.secondary">
                Sin auditorías internas registradas en este ciclo.
              </Typography>
            ) : (
              <Stack spacing={1}>
                {bundle.internal_audits.map((a) => {
                  const st = INTERNAL_AUDIT_STATUS_DISPLAY[a.status] ?? {
                    label: a.status,
                    color: 'default' as const,
                  };
                  return (
                    <Stack
                      key={a.id}
                      direction="row"
                      justifyContent="space-between"
                      alignItems="center"
                      flexWrap="wrap"
                      gap={1}
                    >
                      <Typography variant="body2" sx={tabularSx}>
                        Ciclo {a.year} — Auditor: {a.auditor_name || '—'} · Hallazgos:{' '}
                        {a.findings.length}
                      </Typography>
                      <Chip size="small" label={st.label} color={st.color} />
                    </Stack>
                  );
                })}
              </Stack>
            )}
          </Paper>

          <Paper variant="outlined" sx={{ p: 2.5 }}>
            <Typography variant="h6" sx={{ mb: 1 }}>
              Revisiones por la Dirección ({bundle.management_reviews.length})
            </Typography>
            {bundle.management_reviews.length === 0 ? (
              <Typography variant="body2" color="text.secondary">
                Sin actas de Revisión por la Dirección registradas en este ciclo.
              </Typography>
            ) : (
              <Stack spacing={1}>
                {bundle.management_reviews.map((mr) => (
                  <Stack
                    key={mr.id}
                    direction="row"
                    justifyContent="space-between"
                    alignItems="center"
                    flexWrap="wrap"
                    gap={1}
                  >
                    <Typography variant="body2" sx={tabularSx}>
                      Ciclo {mr.year} — Fecha: {mr.held_on || '—'}
                    </Typography>
                    <Chip
                      size="small"
                      color={mr.approved_at ? 'success' : 'warning'}
                      label={
                        mr.approved_at
                          ? `Aprobada el ${new Date(mr.approved_at).toLocaleDateString('es-CL')}`
                          : 'Pendiente de aprobación'
                      }
                    />
                  </Stack>
                ))}
              </Stack>
            )}
          </Paper>
        </Stack>
      )}

      {/* Tab 4: Clause 10 CAPAs */}
      {tab === 4 && (
        <TableContainer component={Paper} variant="outlined">
          <Table size="small">
            <TableHead>
              <TableRow>
                <TableCell>Cláusula</TableCell>
                <TableCell>Origen</TableCell>
                <TableCell>Descripción</TableCell>
                <TableCell>Estado</TableCell>
                <TableCell>Eficacia</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {bundle.non_conformities.length === 0 ? (
                <TableEmptyRow
                  colSpan={5}
                  title="Sin No Conformidades ni Acciones Correctivas registradas"
                />
              ) : (
                bundle.non_conformities.map((nc) => {
                  const st = CAPA_STATUS_DISPLAY[nc.status] ?? {
                    label: nc.status,
                    color: 'default' as const,
                  };
                  return (
                    <TableRow key={nc.id} hover>
                      <TableCell>Cl. {nc.clause}</TableCell>
                      <TableCell>{CAPA_ORIGIN_DISPLAY[nc.origin] ?? nc.origin}</TableCell>
                      <TableCell>{nc.description}</TableCell>
                      <TableCell>
                        <Chip size="small" label={st.label} color={st.color} />
                      </TableCell>
                      <TableCell>{nc.efficacy_result ?? '—'}</TableCell>
                    </TableRow>
                  );
                })
              )}
            </TableBody>
          </Table>
        </TableContainer>
      )}

      {/* Tab 5: Chronological Audit Trail */}
      {tab === 5 && (
        <Paper variant="outlined" sx={{ overflow: 'hidden' }}>
          <Box sx={{ px: 2.5, py: 2 }}>
            <Typography variant="h6">
              Historial de Auditoría ({bundle.audit_events.length} eventos)
            </Typography>
          </Box>
          <Divider />
          <TableContainer>
            <Table size="small">
              <TableHead>
                <TableRow>
                  <TableCell>Fecha / Hora</TableCell>
                  <TableCell>Cláusula</TableCell>
                  <TableCell>Acción</TableCell>
                  <TableCell>Entidad</TableCell>
                  <TableCell>Actor</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {bundle.audit_events.length === 0 ? (
                  <TableEmptyRow colSpan={5} title="Sin eventos registrados en este ciclo" />
                ) : (
                  bundle.audit_events.map((ev, idx) => (
                    <TableRow key={`${ev.created_at}-${idx}`} hover>
                      <TableCell sx={tabularSx}>
                        {new Date(ev.created_at).toLocaleString('es-CL')}
                      </TableCell>
                      <TableCell>
                        Cl. {ev.clause} ({CLAUSE_LABELS[ev.clause]})
                      </TableCell>
                      <TableCell sx={{ ...monoSx, fontSize: '0.75rem' }}>{ev.action}</TableCell>
                      <TableCell>
                        {ev.entity_type} (
                        <Typography component="span" variant="caption" sx={monoSx}>
                          {ev.entity_id}
                        </Typography>
                        )
                      </TableCell>
                      <TableCell>{ev.actor}</TableCell>
                    </TableRow>
                  ))
                )}
              </TableBody>
            </Table>
          </TableContainer>
        </Paper>
      )}
    </Stack>
  );
}

function CourseEvidenceDialog({
  detail,
  close,
}: {
  detail?: AuditRoomBundle['course_runs'][number];
  close: () => void;
}) {
  if (!detail) return null;
  const { course_run: run, course, checklist: c, relator } = detail;
  const checks: [boolean, string][] = [
    [c.syllabus_linked, 'Diseño instruccional vinculado'],
    [
      c.relator_habilitado,
      relator ? 'Relator habilitado: ' + relator.full_name : 'Relator habilitado',
    ],
    [c.attendance_attached, 'Respaldo de asistencia adjunto'],
    [
      c.grades_recorded,
      run.grades_key
        ? 'Planilla de notas adjunta'
        : c.grades_recorded
          ? 'Notas registradas en la nómina'
          : 'Registro de notas',
    ],
    [c.surveys_collected, 'Respuestas de participantes: ' + detail.survey_response_count],
    [c.diplomas_issued, 'Diploma de participante aprobado'],
  ];
  return (
    <Dialog open onClose={close} fullWidth maxWidth="sm" aria-labelledby="folder-review">
      <DialogTitle id="folder-review">
        {course.name} · {run.starts_on}
      </DialogTitle>
      <DialogContent>
        <Stack spacing={2}>
          <Typography>
            Carpeta del Curso · Cláusula 8{run.client_company ? ' · ' + run.client_company : ''}
          </Typography>
          {checks.map(([ok, label]) => (
            <Stack
              key={label}
              direction="row"
              alignItems="center"
              justifyContent="space-between"
              gap={2}
            >
              <Typography variant="body2">{label}</Typography>
              <Chip
                size="small"
                color={ok ? 'success' : 'warning'}
                label={ok ? 'Registrado' : 'Pendiente'}
              />
            </Stack>
          ))}
          <Divider />
          <Typography variant="body2">
            Participantes: {detail.participant_count} · Aprobados: {detail.passed_count}
          </Typography>
          <Typography variant="body2">
            Diplomas emitidos: {detail.diploma_count ?? 'Sin información'}
          </Typography>
          <Typography variant="caption">
            Este resumen muestra los registros disponibles al ingresar a la sala. No incluye los
            archivos ni la nómina individual.
          </Typography>
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={close}>Volver a las carpetas</Button>
      </DialogActions>
    </Dialog>
  );
}
