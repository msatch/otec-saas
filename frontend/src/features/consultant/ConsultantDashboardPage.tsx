import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import {
  Alert,
  Box,
  Button,
  Chip,
  InputAdornment,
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
  Tooltip,
  Typography,
} from '@mui/material';
import SearchIcon from '@mui/icons-material/Search';
import LoginIcon from '@mui/icons-material/Login';
import WarningAmberIcon from '@mui/icons-material/WarningAmber';
import DomainOutlinedIcon from '@mui/icons-material/DomainOutlined';
import { api } from '@/api/endpoints';
import { ApiError } from '@/api/client';
import { useTenant } from '@/app/TenantContext';
import type { ConsultantOtecSummary, PlanTier, TrafficLight } from '@/domain/nch2728';
import { TRAFFIC_LIGHT_DISPLAY } from '@/domain/statusLabels';
import { PageHeader } from '@/components/ui/PageHeader';
import { TableEmptyRow } from '@/components/ui/EmptyState';
import { SectionSkeleton, TableSkeleton } from '@/components/ui/LoadingSkeleton';
import { monoSx, tabularSx, tokens } from '@/theme/tokens';

const PLAN_LABELS: Record<PlanTier, string> = {
  trial: 'Prueba',
  base: 'Base',
  pro: 'Pro',
};

export function ConsultantDashboardPage() {
  const navigate = useNavigate();
  const { switchOrganization, activeOrganizationId } = useTenant();
  const currentYear = new Date().getFullYear();

  const [search, setSearch] = useState('');
  const [trafficFilter, setTrafficFilter] = useState<TrafficLight | 'all'>('all');

  const portfolioQuery = useQuery({
    queryKey: ['consultant-organizations', currentYear],
    queryFn: () =>
      api.listConsultantOrganizations({
        year: currentYear,
        limit: 100,
        offset: 0,
      }),
    retry: false,
  });

  const allOtecs = useMemo(() => portfolioQuery.data?.data ?? [], [portfolioQuery.data]);

  const stats = useMemo(() => {
    let verde = 0;
    let amarillo = 0;
    let rojo = 0;
    let auditSoon = 0;
    for (const otec of allOtecs) {
      if (otec.traffic_light === 'verde') verde += 1;
      else if (otec.traffic_light === 'amarillo') amarillo += 1;
      else rojo += 1;
      if (otec.days_until_audit != null && otec.days_until_audit <= 30) {
        auditSoon += 1;
      }
    }
    return { total: allOtecs.length, verde, amarillo, rojo, auditSoon };
  }, [allOtecs]);

  const filteredOtecs = useMemo(() => {
    const q = search.trim().toLowerCase();
    return allOtecs.filter((otec) => {
      if (trafficFilter !== 'all' && otec.traffic_light !== trafficFilter) return false;
      if (!q) return true;
      return (
        otec.legal_name.toLowerCase().includes(q) ||
        (otec.brand_name?.toLowerCase().includes(q) ?? false) ||
        otec.rut.toLowerCase().includes(q)
      );
    });
  }, [allOtecs, search, trafficFilter]);

  const handleEnterOtec = (otec: ConsultantOtecSummary) => {
    switchOrganization(otec.organization_id);
    navigate('/');
  };

  const isForbidden =
    portfolioQuery.isError &&
    portfolioQuery.error instanceof ApiError &&
    portfolioQuery.error.status === 403;

  return (
    <Stack spacing={3}>
      <PageHeader
        title="Panel Consultor NCh 2728 — Cartera Multi-OTEC"
        subtitle={`Supervisa el Semáforo NCh 2728, fechas de Auditoría de Seguimiento y brechas críticas de tus OTECs vinculadas (${currentYear}).`}
      />

      {portfolioQuery.isLoading ? (
        <Stack spacing={2.5}>
          <SectionSkeleton lines={2} />
          <TableSkeleton rows={4} />
        </Stack>
      ) : isForbidden ? (
        <Alert severity="warning">
          No tienes membresías con rol de Consultor NCh 2728 activas. Pide a un OTEC que te vincule
          como consultor para habilitar la vista multi-OTEC.
        </Alert>
      ) : portfolioQuery.isError ? (
        <Alert severity="error">
          No se pudo cargar la cartera Multi-OTEC. Intenta recargar la página.
        </Alert>
      ) : (
        <>
          {/* KPI Strip — Unified hairline grid */}
          <Paper variant="outlined" sx={{ overflow: 'hidden' }}>
            <Box
              sx={{
                display: 'grid',
                gridTemplateColumns: { xs: '1fr', sm: 'repeat(2, 1fr)', md: 'repeat(4, 1fr)' },
                gap: '1px',
                bgcolor: tokens.colors.border,
              }}
            >
              <Box sx={{ bgcolor: tokens.colors.surface, p: 2.25 }}>
                <Typography variant="caption" color="text.secondary">
                  Total OTECs vinculadas
                </Typography>
                <Typography variant="h3" sx={{ ...tabularSx, mt: 0.5 }}>
                  {stats.total}
                </Typography>
              </Box>
              <Box sx={{ bgcolor: tokens.colors.surface, p: 2.25 }}>
                <Typography variant="caption" color="text.secondary">
                  Semáforo Verde / Amarillo / Rojo
                </Typography>
                <Stack direction="row" spacing={0.75} sx={{ mt: 1 }} flexWrap="wrap" useFlexGap>
                  <Chip size="small" color="success" label={`${stats.verde} Verde`} />
                  <Chip size="small" color="warning" label={`${stats.amarillo} Amarillo`} />
                  <Chip size="small" color="error" label={`${stats.rojo} Rojo`} />
                </Stack>
              </Box>
              <Box sx={{ bgcolor: tokens.colors.surface, p: 2.25 }}>
                <Typography variant="caption" color="text.secondary">
                  OTECs en riesgo (Rojo)
                </Typography>
                <Typography
                  variant="h3"
                  color={stats.rojo > 0 ? 'error.main' : 'text.primary'}
                  sx={{ ...tabularSx, mt: 0.5 }}
                >
                  {stats.rojo}
                </Typography>
              </Box>
              <Box sx={{ bgcolor: tokens.colors.surface, p: 2.25 }}>
                <Typography variant="caption" color="text.secondary">
                  Auditoría de Seguimiento ≤ 30 días
                </Typography>
                <Typography
                  variant="h3"
                  color={stats.auditSoon > 0 ? 'warning.main' : 'text.primary'}
                  sx={{ ...tabularSx, mt: 0.5 }}
                >
                  {stats.auditSoon}
                </Typography>
              </Box>
            </Box>
          </Paper>

          {/* Search & Traffic Light Filters */}
          <Paper variant="outlined" sx={{ p: 2 }}>
            <Stack
              direction={{ xs: 'column', sm: 'row' }}
              spacing={2}
              justifyContent="space-between"
              alignItems={{ xs: 'stretch', sm: 'center' }}
            >
              <TextField
                size="small"
                placeholder="Buscar por nombre del OTEC o RUT…"
                inputProps={{ 'aria-label': 'Buscar OTEC por nombre o RUT' }}
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                sx={{ minWidth: { sm: 320 } }}
                InputProps={{
                  startAdornment: (
                    <InputAdornment position="start">
                      <SearchIcon fontSize="small" />
                    </InputAdornment>
                  ),
                }}
              />
              <Stack direction="row" spacing={0.75} flexWrap="wrap" useFlexGap>
                {(
                  [
                    { key: 'all', label: `Todos (${stats.total})` },
                    { key: 'rojo', label: `Rojo (${stats.rojo})` },
                    { key: 'amarillo', label: `Amarillo (${stats.amarillo})` },
                    { key: 'verde', label: `Verde (${stats.verde})` },
                  ] as const
                ).map((item) => (
                  <Chip
                    key={item.key}
                    label={item.label}
                    clickable
                    color={
                      trafficFilter === item.key
                        ? item.key === 'all'
                          ? 'primary'
                          : TRAFFIC_LIGHT_DISPLAY[item.key].color
                        : 'default'
                    }
                    variant={trafficFilter === item.key ? 'filled' : 'outlined'}
                    onClick={() => setTrafficFilter(item.key)}
                  />
                ))}
              </Stack>
            </Stack>
          </Paper>

          {/* Multi-OTEC Table */}
          <TableContainer component={Paper} variant="outlined">
            <Table size="small">
              <TableHead>
                <TableRow>
                  <TableCell>OTEC / RUT</TableCell>
                  <TableCell>Plan</TableCell>
                  <TableCell>Próxima Auditoría</TableCell>
                  <TableCell>Semáforo NCh 2728</TableCell>
                  <TableCell>Alertas Clave</TableCell>
                  <TableCell align="right">Acción</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {filteredOtecs.length === 0 ? (
                  <TableEmptyRow
                    colSpan={6}
                    icon={<DomainOutlinedIcon fontSize="small" />}
                    title="No hay OTECs que coincidan con los filtros actuales"
                    description="Ajusta el término de búsqueda o selecciona otro estado del Semáforo NCh 2728."
                  />
                ) : (
                  filteredOtecs.map((otec) => {
                    const traffic = TRAFFIC_LIGHT_DISPLAY[otec.traffic_light];
                    const isActive = otec.organization_id === activeOrganizationId;
                    const alertSummary = otec.alerts.map((a) => a.message).join(' • ');

                    return (
                      <TableRow key={otec.organization_id} hover>
                        <TableCell>
                          <Stack spacing={0.25}>
                            <Stack direction="row" spacing={1} alignItems="center">
                              <Typography variant="body2" fontWeight={600}>
                                {otec.brand_name || otec.legal_name}
                              </Typography>
                              {isActive && <Chip size="small" label="Activa" color="primary" />}
                            </Stack>
                            <Typography variant="caption" color="text.secondary">
                              <Typography component="span" variant="caption" sx={monoSx}>
                                {otec.rut}
                              </Typography>
                              {otec.certifying_body ? ` · ${otec.certifying_body}` : ''}
                            </Typography>
                          </Stack>
                        </TableCell>

                        <TableCell>
                          <Chip
                            size="small"
                            variant="outlined"
                            label={PLAN_LABELS[otec.plan] ?? otec.plan}
                          />
                        </TableCell>

                        <TableCell>
                          {otec.next_audit_date ? (
                            <Stack spacing={0.5}>
                              <Typography variant="body2" sx={tabularSx}>
                                {otec.next_audit_date}
                              </Typography>
                              {otec.days_until_audit != null && (
                                <Chip
                                  size="small"
                                  variant="outlined"
                                  color={otec.days_until_audit <= 30 ? 'warning' : 'default'}
                                  label={
                                    otec.days_until_audit >= 0
                                      ? `En ${otec.days_until_audit} días`
                                      : `Vencida hace ${Math.abs(otec.days_until_audit)} días`
                                  }
                                  sx={{ width: 'fit-content' }}
                                />
                              )}
                            </Stack>
                          ) : (
                            <Typography variant="caption" color="text.secondary">
                              Sin fecha
                            </Typography>
                          )}
                        </TableCell>

                        <TableCell sx={{ minWidth: 170 }}>
                          <Stack spacing={0.5}>
                            <Stack direction="row" spacing={1} alignItems="center">
                              <Typography variant="body2" fontWeight={700} sx={tabularSx}>
                                {otec.readiness_score}%
                              </Typography>
                              <Chip size="small" label={traffic.shortLabel} color={traffic.color} />
                            </Stack>
                            <LinearProgress
                              variant="determinate"
                              value={Math.min(100, Math.max(0, otec.readiness_score))}
                              color={traffic.color}
                              sx={{ height: 6 }}
                            />
                          </Stack>
                        </TableCell>

                        <TableCell>
                          <Stack direction="row" spacing={0.75} flexWrap="wrap" useFlexGap>
                            {otec.overdue_capas_count > 0 && (
                              <Chip
                                size="small"
                                color="error"
                                icon={<WarningAmberIcon />}
                                label={`${otec.overdue_capas_count} NC vencidas`}
                              />
                            )}
                            {otec.pending_relators_count > 0 && (
                              <Chip
                                size="small"
                                color="warning"
                                label={`${otec.pending_relators_count} relatores pend.`}
                              />
                            )}
                            {otec.incomplete_course_runs_count > 0 && (
                              <Chip
                                size="small"
                                color="warning"
                                label={`${otec.incomplete_course_runs_count} carpetas incomp.`}
                              />
                            )}
                            {otec.open_gaps_count > 0 ? (
                              <Tooltip
                                title={alertSummary || `${otec.open_gaps_count} brechas abiertas`}
                              >
                                <Chip
                                  size="small"
                                  variant="outlined"
                                  label={`${otec.open_gaps_count} brechas`}
                                />
                              </Tooltip>
                            ) : (
                              <Typography variant="caption" color="success.dark" fontWeight={600}>
                                Sin alertas críticas
                              </Typography>
                            )}
                          </Stack>
                        </TableCell>

                        <TableCell align="right">
                          <Button
                            size="small"
                            variant="contained"
                            startIcon={<LoginIcon />}
                            onClick={() => handleEnterOtec(otec)}
                          >
                            Entrar a OTEC
                          </Button>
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
    </Stack>
  );
}
