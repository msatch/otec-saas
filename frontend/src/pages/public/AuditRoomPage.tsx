import { useState } from 'react';
import { useParams } from 'react-router-dom';
import { useMutation, useQuery } from '@tanstack/react-query';
import {
  Alert,
  Box,
  Button,
  Chip,
  CircularProgress,
  Container,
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
import LockOpenIcon from '@mui/icons-material/LockOpen';
import { ApiError } from '@/api/client';
import { api } from '@/api/endpoints';
import { CLAUSE_LABELS, type AuditRoomBundle } from '@/domain/nch2728';

export function AuditRoomPage() {
  const { shareToken = '' } = useParams<{ shareToken: string }>();

  const [pin, setPin] = useState('');
  const [bundle, setBundle] = useState<AuditRoomBundle | null>(null);
  const [pinError, setPinError] = useState<string | null>(null);
  const [tab, setTab] = useState(0);

  const infoQuery = useQuery({
    queryKey: ['public-audit-room', shareToken],
    queryFn: () => api.publicGetAuditRoom(shareToken),
    enabled: Boolean(shareToken),
    retry: false,
  });

  const unlockMutation = useMutation({
    mutationFn: () => api.publicUnlockAuditRoom(shareToken, { pin: pin.trim() }),
    onSuccess: (data) => {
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
      <Container maxWidth="sm" sx={{ py: 6 }}>
        <Stack direction="row" spacing={2} alignItems="center" justifyContent="center">
          <CircularProgress size={24} />
          <Typography variant="body2">Cargando Sala de Auditoría…</Typography>
        </Stack>
      </Container>
    );
  }

  if (infoQuery.isError || !info) {
    return (
      <Container maxWidth="sm" sx={{ py: 6 }}>
        <Alert severity="error">
          Esta Sala de Auditoría no existe, ha expirado o fue revocada por el OTEC.
        </Alert>
      </Container>
    );
  }

  if (!bundle) {
    return (
      <Container maxWidth="xs" sx={{ py: 6 }}>
        <Paper variant="outlined" sx={{ p: 3.5 }}>
          <Box component="form" onSubmit={handleUnlock}>
            <Stack spacing={2.5}>
              <Box>
                <Typography variant="overline" color="text.secondary">
                  Sala de Auditoría — Solo Lectura
                </Typography>
                <Typography variant="h5" fontWeight={600}>
                  {info.otec_legal_name}
                </Typography>
                <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>
                  {info.auditor_label} · Ciclo {info.cycle_year}
                </Typography>
                <Typography variant="caption" color="text.secondary">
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
                autoFocus
                fullWidth
                required
              />

              <Button
                type="submit"
                variant="contained"
                size="large"
                startIcon={<LockOpenIcon />}
                disabled={unlockMutation.isPending || pin.length !== 6}
                fullWidth
              >
                {unlockMutation.isPending ? 'Verificando PIN…' : 'Ingresar a Sala de Auditoría'}
              </Button>
            </Stack>
          </Box>
        </Paper>
      </Container>
    );
  }

  return (
    <Container maxWidth="lg" sx={{ py: 4 }}>
      <Stack spacing={3}>
        <Paper variant="outlined" sx={{ p: 2.5 }}>
          <Stack
            direction={{ xs: 'column', sm: 'row' }}
            justifyContent="space-between"
            alignItems={{ xs: 'flex-start', sm: 'center' }}
            spacing={1}
          >
            <Box>
              <Typography variant="overline" color="text.secondary">
                Sala de Auditoría NCh 2728:2015 (Solo Lectura)
              </Typography>
              <Typography variant="h5" fontWeight={600}>
                {bundle.organization.legal_name} — RUT {bundle.organization.rut}
              </Typography>
              <Typography variant="body2" color="text.secondary">
                {info.auditor_label} · Ciclo {info.cycle_year}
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
          <Paper variant="outlined">
            <TableContainer>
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
                  {bundle.sgc_documents.map((doc) => (
                    <TableRow key={doc.id}>
                      <TableCell>{doc.code}</TableCell>
                      <TableCell>{doc.title}</TableCell>
                      <TableCell>Cl. {doc.clause}</TableCell>
                      <TableCell>v{doc.version}</TableCell>
                      <TableCell>
                        <Chip
                          size="small"
                          label={doc.status}
                          color={doc.status === 'approved' ? 'success' : 'default'}
                        />
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </TableContainer>
          </Paper>
        )}

        {/* Tab 1: Clause 7 Relators & Suppliers */}
        {tab === 1 && (
          <Stack spacing={2}>
            <Paper variant="outlined" sx={{ p: 2 }}>
              <Typography variant="h6" gutterBottom>
                Relatores ({bundle.relators.length})
              </Typography>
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
                    {bundle.relators.map((r) => (
                      <TableRow key={r.id}>
                        <TableCell>{r.full_name}</TableCell>
                        <TableCell>{r.rut}</TableCell>
                        <TableCell>
                          <Chip
                            size="small"
                            label={r.status}
                            color={r.status === 'habilitado' ? 'success' : 'warning'}
                          />
                        </TableCell>
                        <TableCell>{r.last_evaluated_at?.slice(0, 10) ?? '—'}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </TableContainer>
            </Paper>

            <Paper variant="outlined" sx={{ p: 2 }}>
              <Typography variant="h6" gutterBottom>
                Proveedores Críticos ({bundle.suppliers.length})
              </Typography>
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
                    {bundle.suppliers.map((s) => (
                      <TableRow key={s.id}>
                        <TableCell>{s.name}</TableCell>
                        <TableCell>{s.rut}</TableCell>
                        <TableCell>{s.critical ? 'Sí' : 'No'}</TableCell>
                        <TableCell>{s.renewal_status ?? '—'}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </TableContainer>
            </Paper>
          </Stack>
        )}

        {/* Tab 2: Clause 8 Course Runs */}
        {tab === 2 && (
          <Paper variant="outlined">
            <TableContainer>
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
                  {bundle.course_runs.map((run) => (
                    <TableRow key={run.id}>
                      <TableCell>{run.course_name ?? run.course_id}</TableCell>
                      <TableCell>
                        {run.starts_on}
                        {run.ends_on ? ` al ${run.ends_on}` : ''}
                      </TableCell>
                      <TableCell>{run.relator_name ?? '—'}</TableCell>
                      <TableCell>{run.status}</TableCell>
                      <TableCell>
                        {run.checklist
                          ? `${run.checklist.completed_count ?? 0}/${run.checklist.total_count ?? 6}`
                          : '—'}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </TableContainer>
          </Paper>
        )}

        {/* Tab 3: Clause 9 KPIs, Internal Audits & Management Reviews */}
        {tab === 3 && (
          <Stack spacing={2}>
            <Paper variant="outlined" sx={{ p: 2 }}>
              <Typography variant="h6" gutterBottom>
                Indicadores de Calidad ({bundle.kpi_summary.year})
              </Typography>
              <Stack direction="row" spacing={1.5} flexWrap="wrap" useFlexGap>
                {bundle.kpi_summary.kpis.map((k) => (
                  <Chip
                    key={k.metric_key}
                    label={`${k.name}: ${k.actual_value != null ? `${k.actual_value.toFixed(1)}%` : 'S/D'} (Meta ${k.target_value}%)`}
                    color={
                      k.status === 'verde'
                        ? 'success'
                        : k.status === 'amarillo'
                          ? 'warning'
                          : 'error'
                    }
                    variant="outlined"
                  />
                ))}
              </Stack>
            </Paper>

            <Paper variant="outlined" sx={{ p: 2 }}>
              <Typography variant="h6" gutterBottom>
                Auditorías Internas ({bundle.internal_audits.length})
              </Typography>
              {bundle.internal_audits.map((a) => (
                <Typography key={a.id} variant="body2">
                  Ciclo {a.year} — Auditor: {a.auditor_name || '—'} · Estado: {a.status} ·
                  Hallazgos: {a.findings.length}
                </Typography>
              ))}
            </Paper>

            <Paper variant="outlined" sx={{ p: 2 }}>
              <Typography variant="h6" gutterBottom>
                Revisiones por la Dirección ({bundle.management_reviews.length})
              </Typography>
              {bundle.management_reviews.map((mr) => (
                <Typography key={mr.id} variant="body2">
                  Ciclo {mr.year} — Fecha: {mr.held_on || '—'} · Aprobada:{' '}
                  {mr.approved_at ? new Date(mr.approved_at).toLocaleDateString('es-CL') : 'Pendiente'}
                </Typography>
              ))}
            </Paper>
          </Stack>
        )}

        {/* Tab 4: Clause 10 CAPAs */}
        {tab === 4 && (
          <Paper variant="outlined">
            <TableContainer>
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
                  {bundle.non_conformities.map((nc) => (
                    <TableRow key={nc.id}>
                      <TableCell>Cl. {nc.clause}</TableCell>
                      <TableCell>{nc.origin}</TableCell>
                      <TableCell>{nc.description}</TableCell>
                      <TableCell>{nc.status}</TableCell>
                      <TableCell>{nc.efficacy_result ?? '—'}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </TableContainer>
          </Paper>
        )}

        {/* Tab 5: Chronological Audit Trail */}
        {tab === 5 && (
          <Paper variant="outlined" sx={{ p: 2 }}>
            <Typography variant="h6" gutterBottom>
              Historial de Auditoría ({bundle.audit_events.length} eventos)
            </Typography>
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
                  {bundle.audit_events.map((ev, idx) => (
                    <TableRow key={`${ev.created_at}-${idx}`}>
                      <TableCell>{new Date(ev.created_at).toLocaleString('es-CL')}</TableCell>
                      <TableCell>
                        Cl. {ev.clause} ({CLAUSE_LABELS[ev.clause]})
                      </TableCell>
                      <TableCell>{ev.action}</TableCell>
                      <TableCell>
                        {ev.entity_type} ({ev.entity_id})
                      </TableCell>
                      <TableCell>{ev.actor}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </TableContainer>
          </Paper>
        )}
      </Stack>
    </Container>
  );
}
