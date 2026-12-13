import { useState } from 'react';
import { Link as RouterLink } from 'react-router-dom';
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
import FolderZipOutlinedIcon from '@mui/icons-material/FolderZipOutlined';
import LockOutlinedIcon from '@mui/icons-material/LockOutlined';
import LinkIcon from '@mui/icons-material/Link';
import { api } from '@/api/endpoints';
import { ApiError } from '@/api/client';
import { useTenant } from '@/app/TenantContext';
import { UpgradePlanDialog } from '@/features/billing/UpgradePlanDialog';
import { CLAUSE_LABELS, type CreateAuditRoomResult } from '@/domain/nch2728';
import { TRAFFIC_LIGHT_DISPLAY } from '@/domain/statusLabels';
import { PageHeader } from '@/components/ui/PageHeader';
import { EmptyState } from '@/components/ui/EmptyState';
import { SectionSkeleton, TableSkeleton } from '@/components/ui/LoadingSkeleton';
import { monoSx, tabularSx, tokens } from '@/theme/tokens';

function toAbsoluteUrl(pathOrUrl: string): string {
  if (/^https?:\/\//i.test(pathOrUrl)) return pathOrUrl;
  return `${window.location.origin}${pathOrUrl.startsWith('/') ? '' : '/'}${pathOrUrl}`;
}

export function ModoAuditoriaPage() {
  const currentYear = new Date().getFullYear();
  const queryClient = useQueryClient();
  const { activeOrganizationId, canManageBilling } = useTenant();

  const [createOpen, setCreateOpen] = useState(false);
  const [auditorLabel, setAuditorLabel] = useState('');
  const [cycleYear, setCycleYear] = useState<number>(currentYear);
  const [expiresInDays, setExpiresInDays] = useState<number>(14);
  const [pin, setPin] = useState('');
  const [createdRoom, setCreatedRoom] = useState<CreateAuditRoomResult | null>(null);
  const [copiedUrl, setCopiedUrl] = useState(false);
  const [upgradeModalReason, setUpgradeModalReason] = useState<string | null>(null);
  const [upgradeInitialPlan, setUpgradeInitialPlan] = useState<'base' | 'pro'>('base');
  const [exportError, setExportError] = useState<string | null>(null);
  const [exportingZip, setExportingZip] = useState(false);

  const readinessQuery = useQuery({
    queryKey: ['readiness', currentYear, activeOrganizationId],
    queryFn: () => api.getReadiness(currentYear),
    refetchOnMount: 'always',
  });

  const roomsQuery = useQuery({
    queryKey: ['audit-rooms', activeOrganizationId],
    queryFn: () => api.listAuditRooms(),
  });

  const subQuery = useQuery({
    queryKey: ['billing-subscription', activeOrganizationId],
    queryFn: async () => {
      if (typeof api.getSubscription !== 'function') return null;
      return api.getSubscription();
    },
    staleTime: 60_000,
    retry: false,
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
    onError: (err) => {
      if (
        err instanceof ApiError &&
        (err.status === 402 ||
          err.code === 'PLAN_LIMIT_EXCEEDED' ||
          err.code === 'TRIAL_EXPIRED')
      ) {
        setCreateOpen(false);
        setUpgradeInitialPlan('base');
        setUpgradeModalReason(err.message);
      }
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
  const sub = subQuery.data;
  const canExportZip = sub ? sub.capabilities.annual_zip_export : true;
  const pinValid = /^\d{6}$/.test(pin);

  const handleExportAnnualZip = async () => {
    setExportError(null);
    if (!canExportZip) {
      setUpgradeInitialPlan('pro');
      setUpgradeModalReason(
        'El Archivo ZIP Anual 1-Clic de evidencias (Cláusulas 4–10) está disponible en Plan OTEC Pro (3,0 UF/mes).',
      );
      return;
    }
    setExportingZip(true);
    try {
      const blob = await api.exportAnnualAuditZip(currentYear);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `evidencias-nch2728-${currentYear}.zip`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch (err) {
      if (
        err instanceof ApiError &&
        (err.status === 402 ||
          err.code === 'PLAN_LIMIT_EXCEEDED' ||
          err.code === 'TRIAL_EXPIRED')
      ) {
        setUpgradeInitialPlan('pro');
        setUpgradeModalReason(err.message);
        return;
      }
      setExportError(
        err instanceof Error
          ? err.message
          : 'No se pudo generar el archivo ZIP anual de evidencias.',
      );
    } finally {
      setExportingZip(false);
    }
  };

  return (
    <Stack spacing={3}>
      <PageHeader
        title="Modo Auditoría y Sala de Auditoría"
        clauseTag="Cláusulas 4–10"
        subtitle="Evaluación determinista de cumplimiento NCh 2728:2015 y portal de solo lectura con PIN para auditores externos acreditados INN."
      />

      {/* Semáforo NCh 2728 + Per-Clause Breakdown (hairline grid, zero nested cards) */}
      {readinessQuery.isLoading ? (
        <SectionSkeleton lines={4} />
      ) : readinessQuery.isError ? (
        <Alert severity="error">No se pudo cargar el reporte de preparación para auditoría.</Alert>
      ) : readiness ? (
        <Paper variant="outlined">
          <Box sx={{ p: { xs: 2.5, sm: 3 } }}>
            <Stack spacing={2.5}>
              <Stack
                direction={{ xs: 'column', md: 'row' }}
                justifyContent="space-between"
                alignItems={{ xs: 'flex-start', md: 'center' }}
                spacing={2}
              >
                <Box>
                  <Typography variant="h6">Semáforo NCh 2728 — Ciclo {readiness.year}</Typography>
                  <Typography variant="body2" color="text.secondary" sx={tabularSx}>
                    Actualizado: {new Date(readiness.computed_at).toLocaleString('es-CL')}
                  </Typography>
                </Box>
                <Stack direction="row" spacing={1.25} alignItems="center" flexWrap="wrap" useFlexGap>
                  <Typography variant="h3" sx={tabularSx}>
                    {readiness.score}%
                  </Typography>
                  <Chip
                    label={TRAFFIC_LIGHT_DISPLAY[readiness.traffic_light].label}
                    color={TRAFFIC_LIGHT_DISPLAY[readiness.traffic_light].color}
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
                color={TRAFFIC_LIGHT_DISPLAY[readiness.traffic_light].color}
                sx={{ height: 8 }}
              />

              {/* Per-clause breakdown — Unified hairline grid */}
              {readiness.clauses.length > 0 && (
                <Box sx={{ pt: 0.5 }}>
                  <Typography variant="subtitle1" sx={{ mb: 1.5 }}>
                    Desglose por Cláusula (Cláusulas 4–10)
                  </Typography>
                  <Box
                    sx={{
                      display: 'grid',
                      gridTemplateColumns: {
                        xs: '1fr',
                        sm: 'repeat(2, 1fr)',
                        md: 'repeat(4, 1fr)',
                      },
                      gap: '1px',
                      bgcolor: tokens.colors.border,
                      border: `1px solid ${tokens.colors.border}`,
                      borderRadius: `${tokens.radii.sm}px`,
                      overflow: 'hidden',
                    }}
                  >
                    {readiness.clauses.map((cl) => {
                      const pct = cl.max_score > 0 ? Math.round((cl.score / cl.max_score) * 100) : 0;
                      const clColor = TRAFFIC_LIGHT_DISPLAY[cl.traffic_light].color;
                      return (
                        <Box
                          key={cl.clause}
                          sx={{
                            bgcolor: tokens.colors.surface,
                            p: 1.75,
                            display: 'flex',
                            flexDirection: 'column',
                            justifyContent: 'space-between',
                            gap: 1,
                          }}
                        >
                          <Box>
                            <Stack direction="row" justifyContent="space-between" alignItems="center">
                              <Typography variant="subtitle2">Cláusula {cl.clause}</Typography>
                              <Chip
                                size="small"
                                label={`${cl.score}/${cl.max_score}`}
                                color={clColor}
                              />
                            </Stack>
                            <Typography
                              variant="caption"
                              color="text.secondary"
                              sx={{ display: 'block', mt: 0.5 }}
                            >
                              {CLAUSE_LABELS[cl.clause]}
                            </Typography>
                          </Box>
                          <LinearProgress
                            variant="determinate"
                            value={pct}
                            color={clColor}
                            sx={{ height: 6 }}
                          />
                        </Box>
                      );
                    })}
                  </Box>
                </Box>
              )}
            </Stack>
          </Box>

          <Divider />

          {/* Clickable Gaps */}
          <Box sx={{ p: { xs: 2.5, sm: 3 } }}>
            <Typography variant="subtitle1" sx={{ mb: 1.5 }}>
              Brechas Detectadas ({readiness.gaps.length})
            </Typography>
            {readiness.gaps.length === 0 ? (
              <Alert severity="success">
                Excelente. No se detectaron brechas para el ciclo {readiness.year}.
              </Alert>
            ) : (
              <List
                dense
                disablePadding
                sx={{
                  border: `1px solid ${tokens.colors.border}`,
                  borderRadius: `${tokens.radii.sm}px`,
                  overflow: 'hidden',
                }}
              >
                {readiness.gaps.map((gap, idx) => (
                  <ListItemButton
                    key={`${gap.clause}-${idx}`}
                    component={RouterLink}
                    to={gap.action_route}
                    divider={idx < readiness.gaps.length - 1}
                    sx={{ py: 1.25, px: 2 }}
                  >
                    <ListItemText
                      primary={gap.message}
                      primaryTypographyProps={{ fontWeight: 500 }}
                      secondary={`Cláusula ${gap.clause}: ${CLAUSE_LABELS[gap.clause]}`}
                    />
                    <Stack direction="row" spacing={1} alignItems="center" sx={{ ml: 2, flexShrink: 0 }}>
                      <Chip
                        size="small"
                        label={gap.severity === 'high' ? 'Alta' : 'Media'}
                        color={gap.severity === 'high' ? 'error' : 'warning'}
                      />
                      <ArrowForwardIcon fontSize="small" color="action" />
                    </Stack>
                  </ListItemButton>
                ))}
              </List>
            )}
          </Box>
        </Paper>
      ) : null}

      {/* Archivo Anual de Evidencias (ZIP — Plan Pro) */}
      <Paper variant="outlined" sx={{ p: { xs: 2.5, sm: 3 } }}>
        <Stack
          direction={{ xs: 'column', sm: 'row' }}
          justifyContent="space-between"
          alignItems={{ xs: 'flex-start', sm: 'center' }}
          spacing={2}
        >
          <Box>
            <Stack direction="row" spacing={1} alignItems="center">
              <Typography variant="h6">Archivo Anual de Evidencias (ZIP 1-Clic)</Typography>
              {!canExportZip && (
                <Chip size="small" label="Plan Pro" color="primary" />
              )}
            </Stack>
            <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5, maxWidth: '68ch' }}>
              Exporta en un solo archivo ZIP estructurado (Cláusulas 4–10) todas las evidencias del
              ciclo {currentYear} para respaldo de 3 años y Auditoría de Seguimiento.
            </Typography>
          </Box>
          <Button
            variant={canExportZip ? 'contained' : 'outlined'}
            size="small"
            startIcon={canExportZip ? <FolderZipOutlinedIcon /> : <LockOutlinedIcon />}
            disabled={exportingZip || subQuery.isLoading}
            onClick={() => void handleExportAnnualZip()}
            sx={{ flexShrink: 0 }}
          >
            {exportingZip ? 'Generando ZIP…' : `Exportar ZIP ${currentYear}`}
          </Button>
        </Stack>
        {exportError && (
          <Alert severity="error" sx={{ mt: 2 }} onClose={() => setExportError(null)}>
            {exportError}
          </Alert>
        )}
      </Paper>

      {/* Sala de Auditoría Manager */}
      {roomsQuery.isLoading ? (
        <TableSkeleton rows={3} />
      ) : (
        <Paper variant="outlined" sx={{ overflow: 'hidden' }}>
          <Stack
            direction={{ xs: 'column', sm: 'row' }}
            justifyContent="space-between"
            alignItems={{ xs: 'flex-start', sm: 'center' }}
            spacing={2}
            sx={{ px: { xs: 2.5, sm: 3 }, py: 2.25 }}
          >
            <Box>
              <Typography variant="h6">Sala de Auditoría (Enlaces con PIN)</Typography>
              <Typography variant="body2" color="text.secondary" sx={{ mt: 0.25 }}>
                Crea un acceso temporal de solo lectura protegido con PIN de 6 dígitos para el
                auditor externo.
              </Typography>
            </Box>
            <Button
              variant="contained"
              size="small"
              startIcon={<AddLinkIcon />}
              sx={{ flexShrink: 0 }}
              onClick={() => {
                setCreatedRoom(null);
                setCreateOpen(true);
              }}
            >
              Crear Sala de Auditoría
            </Button>
          </Stack>

          <Divider />

          {roomsQuery.isError ? (
            <Box sx={{ p: 2.5 }}>
              <Alert severity="error">No se pudieron cargar las Salas de Auditoría.</Alert>
            </Box>
          ) : rooms.length === 0 ? (
            <EmptyState
              icon={<LinkIcon fontSize="small" />}
              title="Sin Salas de Auditoría activas"
              description="Genera un enlace temporal con PIN de 6 dígitos desde «Crear Sala de Auditoría» cuando recibas la fecha de tu Auditoría de Seguimiento."
              compact
            />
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
                      <TableRow key={room.id} hover>
                        <TableCell>
                          <Typography variant="body2" fontWeight={600}>
                            {room.auditor_label}
                          </Typography>
                        </TableCell>
                        <TableCell sx={tabularSx}>{room.cycle_year}</TableCell>
                        <TableCell sx={tabularSx}>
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
      )}

      {/* Create Audit Room Dialog (no nested Paper inside Dialog) */}
      <Dialog open={createOpen} onClose={() => setCreateOpen(false)} maxWidth="sm" fullWidth>
        <DialogTitle>Crear Sala de Auditoría</DialogTitle>
        <DialogContent dividers>
          {createdRoom ? (
            <Stack spacing={2}>
              <Alert severity="success">
                Sala de Auditoría creada. Copia y comparte el enlace junto con el PIN de 6 dígitos
                por un canal seguro.
              </Alert>
              <Box
                sx={{
                  p: 2,
                  bgcolor: tokens.colors.canvas,
                  border: `1px solid ${tokens.colors.border}`,
                  borderRadius: `${tokens.radii.sm}px`,
                }}
              >
                <Typography variant="caption" color="text.secondary" display="block">
                  Enlace de solo lectura
                </Typography>
                <Typography
                  variant="body2"
                  sx={{ ...monoSx, mt: 0.5, wordBreak: 'break-all' }}
                >
                  {toAbsoluteUrl(createdRoom.share_url)}
                </Typography>
              </Box>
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
                InputProps={{ sx: monoSx }}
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

      <UpgradePlanDialog
        open={Boolean(upgradeModalReason)}
        onClose={() => setUpgradeModalReason(null)}
        initialPlan={upgradeInitialPlan}
        availablePlans={sub?.available_plans}
        ufClpRate={sub?.uf_clp_rate}
        currentPlan={sub?.plan}
        canManageBilling={canManageBilling}
        reasonMessage={upgradeModalReason}
      />
    </Stack>
  );
}
