import { useState } from 'react';
import { Link as RouterLink } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Alert,
  Box,
  Button,
  Chip,
  CircularProgress,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Divider,
  LinearProgress,
  List,
  ListItemButton,
  ListItemText,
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
import AddLinkIcon from '@mui/icons-material/AddLink';
import ArrowForwardIcon from '@mui/icons-material/ArrowForward';
import ContentCopyIcon from '@mui/icons-material/ContentCopy';
import CheckIcon from '@mui/icons-material/Check';
import BlockIcon from '@mui/icons-material/Block';
import { api } from '@/api/endpoints';
import { CLAUSE_LABELS, type CreateAuditRoomResult, type TrafficLight } from '@/domain/nch2728';

const TRAFFIC_COLOR: Record<TrafficLight, 'success' | 'warning' | 'error'> = {
  verde: 'success',
  amarillo: 'warning',
  rojo: 'error',
};

function toAbsoluteUrl(pathOrUrl: string): string {
  if (/^https?:\/\//i.test(pathOrUrl)) return pathOrUrl;
  return `${window.location.origin}${pathOrUrl.startsWith('/') ? '' : '/'}${pathOrUrl}`;
}

export function ModoAuditoriaPage() {
  const currentYear = new Date().getFullYear();
  const queryClient = useQueryClient();

  const [createOpen, setCreateOpen] = useState(false);
  const [auditorLabel, setAuditorLabel] = useState('');
  const [cycleYear, setCycleYear] = useState<number>(currentYear);
  const [expiresInDays, setExpiresInDays] = useState<number>(14);
  const [pin, setPin] = useState('');
  const [createdRoom, setCreatedRoom] = useState<CreateAuditRoomResult | null>(null);
  const [copiedUrl, setCopiedUrl] = useState(false);

  const readinessQuery = useQuery({
    queryKey: ['readiness', currentYear],
    queryFn: () => api.getReadiness(currentYear),
  });

  const roomsQuery = useQuery({
    queryKey: ['audit-rooms'],
    queryFn: () => api.listAuditRooms(),
  });

  const createRoomMutation = useMutation({
    mutationFn: () =>
      api.createAuditRoom({
        auditor_label: auditorLabel.trim(),
        cycle_year: cycleYear,
        expires_in_days: expiresInDays,
        pin: pin.trim(),
      }),
    onSuccess: (res) => {
      queryClient.invalidateQueries({ queryKey: ['audit-rooms'] });
      setCreatedRoom(res);
      setAuditorLabel('');
      setPin('');
    },
  });

  const revokeMutation = useMutation({
    mutationFn: (id: string) => api.revokeAuditRoom(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['audit-rooms'] });
    },
  });

  const handleCopyShareUrl = async (url: string) => {
    try {
      await navigator.clipboard.writeText(toAbsoluteUrl(url));
      setCopiedUrl(true);
      setTimeout(() => setCopiedUrl(false), 2000);
    } catch {
      // Clipboard API unavailable
    }
  };

  const readiness = readinessQuery.data;
  const rooms = roomsQuery.data?.data ?? [];
  const pinValid = /^\d{6}$/.test(pin);

  return (
    <Stack spacing={3}>
      <Box>
        <Typography variant="h4" fontWeight={600}>
          Modo Auditoría y Sala de Auditoría
        </Typography>
        <Typography variant="body2" color="text.secondary">
          Evaluación determinista de cumplimiento NCh 2728:2015 (Cláusulas 4 a 10) y acceso de solo
          lectura con PIN para auditores externos acreditados INN.
        </Typography>
      </Box>

      {/* Semáforo NCh 2728 Hero + Per-Clause Breakdown */}
      <Paper variant="outlined" sx={{ p: 3 }}>
        {readinessQuery.isLoading ? (
          <Stack direction="row" spacing={2} alignItems="center">
            <CircularProgress size={24} />
            <Typography variant="body2">Calculando Semáforo NCh 2728…</Typography>
          </Stack>
        ) : readinessQuery.isError ? (
          <Alert severity="error">No se pudo cargar el reporte de preparación para auditoría.</Alert>
        ) : readiness ? (
          <Stack spacing={3}>
            <Stack
              direction={{ xs: 'column', md: 'row' }}
              justifyContent="space-between"
              alignItems={{ xs: 'flex-start', md: 'center' }}
              spacing={2}
            >
              <Box>
                <Typography variant="h6">Semáforo NCh 2728 — Ciclo {readiness.year}</Typography>
                <Typography variant="body2" color="text.secondary">
                  Actualizado: {new Date(readiness.computed_at).toLocaleString('es-CL')}
                </Typography>
              </Box>
              <Stack direction="row" spacing={1.5} alignItems="center" flexWrap="wrap" useFlexGap>
                <Typography variant="h3" fontWeight={700}>
                  {readiness.score}%
                </Typography>
                <Chip
                  label={readiness.traffic_light.toUpperCase()}
                  color={TRAFFIC_COLOR[readiness.traffic_light]}
                />
                {readiness.days_until_audit != null && (
                  <Chip
                    variant="outlined"
                    color={readiness.days_until_audit <= 30 ? 'warning' : 'info'}
                    label={
                      readiness.days_until_audit >= 0
                        ? `${readiness.days_until_audit} días para Auditoría de Seguimiento`
                        : `Auditoría vencida hace ${Math.abs(readiness.days_until_audit)} días`
                    }
                  />
                )}
              </Stack>
            </Stack>

            <LinearProgress
              variant="determinate"
              value={Math.min(100, Math.max(0, readiness.score))}
              color={TRAFFIC_COLOR[readiness.traffic_light]}
              sx={{ height: 10, borderRadius: 1 }}
            />

            {/* Per-clause breakdown */}
            <Box>
              <Typography variant="subtitle1" fontWeight={600} gutterBottom>
                Desglose por Cláusula (Cláusulas 4–10)
              </Typography>
              <Box
                sx={{
                  display: 'grid',
                  gridTemplateColumns: { xs: '1fr', sm: 'repeat(2, 1fr)', md: 'repeat(4, 1fr)' },
                  gap: 1.5,
                }}
              >
                {readiness.clauses.map((cl) => {
                  const pct = cl.max_score > 0 ? Math.round((cl.score / cl.max_score) * 100) : 0;
                  return (
                    <Paper key={cl.clause} variant="outlined" sx={{ p: 1.5 }}>
                      <Stack spacing={0.75}>
                        <Stack direction="row" justifyContent="space-between" alignItems="center">
                          <Typography variant="subtitle2" fontWeight={600}>
                            Cláusula {cl.clause}
                          </Typography>
                          <Chip
                            size="small"
                            label={`${cl.score}/${cl.max_score}`}
                            color={TRAFFIC_COLOR[cl.traffic_light]}
                          />
                        </Stack>
                        <Typography variant="caption" color="text.secondary">
                          {CLAUSE_LABELS[cl.clause]}
                        </Typography>
                        <LinearProgress
                          variant="determinate"
                          value={pct}
                          color={TRAFFIC_COLOR[cl.traffic_light]}
                          sx={{ height: 6, borderRadius: 1 }}
                        />
                      </Stack>
                    </Paper>
                  );
                })}
              </Box>
            </Box>

            <Divider />

            {/* Clickable Gaps */}
            <Box>
              <Typography variant="subtitle1" fontWeight={600} gutterBottom>
                Brechas Detectadas ({readiness.gaps.length})
              </Typography>
              {readiness.gaps.length === 0 ? (
                <Alert severity="success">
                  Excelente. No se detectaron brechas para el ciclo {readiness.year}.
                </Alert>
              ) : (
                <List dense disablePadding>
                  {readiness.gaps.map((gap, idx) => (
                    <ListItemButton
                      key={`${gap.clause}-${idx}`}
                      component={RouterLink}
                      to={gap.action_route}
                      divider={idx < readiness.gaps.length - 1}
                    >
                      <ListItemText
                        primary={gap.message}
                        secondary={`Cláusula ${gap.clause}: ${CLAUSE_LABELS[gap.clause]}`}
                      />
                      <Stack direction="row" spacing={1} alignItems="center">
                        <Chip
                          size="small"
                          label={gap.severity === 'high' ? 'Alta' : 'Media'}
                          color={gap.severity === 'high' ? 'error' : 'warning'}
                          variant="outlined"
                        />
                        <ArrowForwardIcon fontSize="small" color="action" />
                      </Stack>
                    </ListItemButton>
                  ))}
                </List>
              )}
            </Box>
          </Stack>
        ) : null}
      </Paper>

      {/* Sala de Auditoría Manager */}
      <Paper variant="outlined" sx={{ p: 3 }}>
        <Stack
          direction={{ xs: 'column', sm: 'row' }}
          justifyContent="space-between"
          alignItems={{ xs: 'flex-start', sm: 'center' }}
          spacing={2}
          sx={{ mb: 2 }}
        >
          <Box>
            <Typography variant="h6">Sala de Auditoría (Enlaces con PIN)</Typography>
            <Typography variant="body2" color="text.secondary">
              Crea un acceso temporal de solo lectura protegido con PIN de 6 dígitos para el auditor
              externo.
            </Typography>
          </Box>
          <Button
            variant="contained"
            size="small"
            startIcon={<AddLinkIcon />}
            onClick={() => {
              setCreatedRoom(null);
              setCreateOpen(true);
            }}
          >
            Crear Sala de Auditoría
          </Button>
        </Stack>

        {roomsQuery.isLoading ? (
          <Stack direction="row" spacing={2} alignItems="center">
            <CircularProgress size={20} />
            <Typography variant="body2">Cargando Salas de Auditoría…</Typography>
          </Stack>
        ) : roomsQuery.isError ? (
          <Alert severity="error">No se pudieron cargar las Salas de Auditoría.</Alert>
        ) : rooms.length === 0 ? (
          <Alert severity="info">
            No has creado ninguna Sala de Auditoría todavía.
          </Alert>
        ) : (
          <TableContainer>
            <Table size="small">
              <TableHead>
                <TableRow>
                  <TableCell>Auditor / Organismo</TableCell>
                  <TableCell>Ciclo</TableCell>
                  <TableCell>Vence</TableCell>
                  <TableCell>Estado</TableCell>
                  <TableCell align="right">Acción</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {rooms.map((room) => {
                  const isRevoked = Boolean(room.revoked_at);
                  const isExpired = new Date(room.expires_at).getTime() < Date.now();
                  return (
                    <TableRow key={room.id}>
                      <TableCell>{room.auditor_label}</TableCell>
                      <TableCell>{room.cycle_year}</TableCell>
                      <TableCell>
                        {new Date(room.expires_at).toLocaleDateString('es-CL')}
                      </TableCell>
                      <TableCell>
                        <Chip
                          size="small"
                          label={isRevoked ? 'Revocada' : isExpired ? 'Expirada' : 'Activa'}
                          color={isRevoked || isExpired ? 'default' : 'success'}
                        />
                      </TableCell>
                      <TableCell align="right">
                        {!isRevoked && !isExpired ? (
                          <Button
                            size="small"
                            color="error"
                            variant="outlined"
                            startIcon={<BlockIcon />}
                            disabled={revokeMutation.isPending}
                            onClick={() => revokeMutation.mutate(room.id)}
                          >
                            Revocar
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
        )}
      </Paper>

      {/* Create Audit Room Dialog */}
      <Dialog open={createOpen} onClose={() => setCreateOpen(false)} maxWidth="sm" fullWidth>
        <DialogTitle>Crear Sala de Auditoría</DialogTitle>
        <DialogContent dividers>
          {createdRoom ? (
            <Stack spacing={2}>
              <Alert severity="success">
                Sala de Auditoría creada. Copia y comparte el enlace junto con el PIN de 6 dígitos
                por un canal seguro.
              </Alert>
              <Paper variant="outlined" sx={{ p: 2 }}>
                <Typography variant="caption" color="text.secondary">
                  Enlace de solo lectura
                </Typography>
                <Typography variant="body2" sx={{ fontFamily: 'monospace', wordBreak: 'break-all' }}>
                  {toAbsoluteUrl(createdRoom.share_url)}
                </Typography>
              </Paper>
              <Button
                variant="contained"
                startIcon={copiedUrl ? <CheckIcon /> : <ContentCopyIcon />}
                onClick={() => handleCopyShareUrl(createdRoom.share_url)}
              >
                {copiedUrl ? 'Enlace copiado' : 'Copiar enlace'}
              </Button>
            </Stack>
          ) : (
            <Stack spacing={2} sx={{ mt: 0.5 }}>
              <TextField
                label="Etiqueta del Auditor / Organismo Certificador"
                placeholder="Ej: Auditoría Seguimiento 2026 — SGS"
                size="small"
                value={auditorLabel}
                onChange={(e) => setAuditorLabel(e.target.value)}
                fullWidth
                required
              />
              <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
                <TextField
                  label="Año del ciclo"
                  type="number"
                  size="small"
                  value={cycleYear}
                  onChange={(e) => setCycleYear(Number(e.target.value))}
                  fullWidth
                />
                <TextField
                  label="Vigencia (días)"
                  type="number"
                  size="small"
                  value={expiresInDays}
                  onChange={(e) => setExpiresInDays(Number(e.target.value))}
                  inputProps={{ min: 1, max: 60 }}
                  fullWidth
                />
              </Stack>
              <TextField
                label="PIN de acceso (6 dígitos)"
                size="small"
                value={pin}
                onChange={(e) => setPin(e.target.value.replace(/\D/g, '').slice(0, 6))}
                helperText="Exactamente 6 dígitos numéricos."
                error={pin.length > 0 && !pinValid}
                fullWidth
                required
              />
              {createRoomMutation.isError && (
                <Alert severity="error">No se pudo crear la Sala de Auditoría.</Alert>
              )}
            </Stack>
          )}
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setCreateOpen(false)}>Cerrar</Button>
          {!createdRoom && (
            <Button
              variant="contained"
              disabled={createRoomMutation.isPending || !auditorLabel.trim() || !pinValid}
              onClick={() => createRoomMutation.mutate()}
            >
              Generar Enlace
            </Button>
          )}
        </DialogActions>
      </Dialog>
    </Stack>
  );
}
