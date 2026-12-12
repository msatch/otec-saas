import { Link as RouterLink } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import {
  Alert,
  Box,
  Button,
  Chip,
  CircularProgress,
  Divider,
  LinearProgress,
  List,
  ListItemButton,
  ListItemText,
  Paper,
  Stack,
  Typography,
} from '@mui/material';
import CheckCircleOutlineIcon from '@mui/icons-material/CheckCircleOutline';
import WarningAmberIcon from '@mui/icons-material/WarningAmber';
import ErrorOutlineIcon from '@mui/icons-material/ErrorOutline';
import ArrowForwardIcon from '@mui/icons-material/ArrowForward';
import RocketLaunchIcon from '@mui/icons-material/RocketLaunch';
import AddCircleOutlineIcon from '@mui/icons-material/AddCircleOutline';
import FactCheckIcon from '@mui/icons-material/FactCheck';
import { api } from '@/api/endpoints';
import { CLAUSE_LABELS, type TrafficLight } from '@/domain/nch2728';

const TRAFFIC_LIGHT_META: Record<
  TrafficLight,
  { label: string; color: 'success' | 'warning' | 'error' }
> = {
  verde: { label: 'Listo para auditoría', color: 'success' },
  amarillo: { label: 'Atención requerida', color: 'warning' },
  rojo: { label: 'Riesgo de hallazgos', color: 'error' },
};

function trafficIcon(light: TrafficLight) {
  if (light === 'verde') return <CheckCircleOutlineIcon color="success" />;
  if (light === 'amarillo') return <WarningAmberIcon color="warning" />;
  return <ErrorOutlineIcon color="error" />;
}

export function DashboardPage() {
  const currentYear = new Date().getFullYear();

  const readinessQuery = useQuery({
    queryKey: ['readiness', currentYear],
    queryFn: () => api.getReadiness(currentYear),
  });

  const kpisQuery = useQuery({
    queryKey: ['kpis-summary', currentYear],
    queryFn: () => api.getKpiSummary(currentYear),
  });

  const readiness = readinessQuery.data;
  const kpis = kpisQuery.data;

  return (
    <Stack spacing={3}>
      {/* Header + Quick Actions */}
      <Stack
        direction={{ xs: 'column', sm: 'row' }}
        justifyContent="space-between"
        alignItems={{ xs: 'flex-start', sm: 'center' }}
        spacing={2}
      >
        <Box>
          <Typography variant="h4" fontWeight={600}>
            Panel Operacional OTEC
          </Typography>
          <Typography variant="body2" color="text.secondary">
            Estado de cumplimiento NCh 2728:2015 e indicadores de calidad del año {currentYear}.
          </Typography>
        </Box>
        <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>
          <Button
            component={RouterLink}
            to="/app/onboarding"
            variant="outlined"
            size="small"
            startIcon={<RocketLaunchIcon />}
          >
            Onboarding
          </Button>
          <Button
            component={RouterLink}
            to="/app/cursos"
            variant="outlined"
            size="small"
            startIcon={<AddCircleOutlineIcon />}
          >
            Nuevo Curso
          </Button>
          <Button
            component={RouterLink}
            to="/app/auditoria"
            variant="contained"
            size="small"
            startIcon={<FactCheckIcon />}
          >
            Modo Auditoría
          </Button>
        </Stack>
      </Stack>

      {/* Semáforo NCh 2728 */}
      <Paper variant="outlined" sx={{ p: 3 }}>
        {readinessQuery.isLoading ? (
          <Stack direction="row" spacing={2} alignItems="center">
            <CircularProgress size={24} />
            <Typography variant="body2">Calculando Semáforo NCh 2728…</Typography>
          </Stack>
        ) : readinessQuery.isError ? (
          <Alert severity="error">
            No se pudo cargar el Semáforo NCh 2728. Intenta recargar la página.
          </Alert>
        ) : readiness ? (
          <Stack spacing={2.5}>
            <Stack
              direction={{ xs: 'column', md: 'row' }}
              justifyContent="space-between"
              alignItems={{ xs: 'flex-start', md: 'center' }}
              spacing={2}
            >
              <Stack direction="row" spacing={1.5} alignItems="center">
                {trafficIcon(readiness.traffic_light)}
                <Box>
                  <Typography variant="h6">Semáforo NCh 2728</Typography>
                  <Typography variant="body2" color="text.secondary">
                    Preparación general para Auditoría de Seguimiento
                  </Typography>
                </Box>
              </Stack>

              <Stack direction="row" spacing={1.5} alignItems="center" flexWrap="wrap" useFlexGap>
                <Typography variant="h4" fontWeight={700}>
                  {readiness.score}%
                </Typography>
                <Chip
                  label={TRAFFIC_LIGHT_META[readiness.traffic_light].label}
                  color={TRAFFIC_LIGHT_META[readiness.traffic_light].color}
                />
                {readiness.days_until_audit != null && (
                  <Chip
                    variant="outlined"
                    color={readiness.days_until_audit <= 30 ? 'warning' : 'info'}
                    label={
                      readiness.days_until_audit >= 0
                        ? `Auditoría de Seguimiento en ${readiness.days_until_audit} días`
                        : `Fecha de auditoría vencida hace ${Math.abs(readiness.days_until_audit)} días`
                    }
                  />
                )}
              </Stack>
            </Stack>

            <LinearProgress
              variant="determinate"
              value={Math.min(100, Math.max(0, readiness.score))}
              color={TRAFFIC_LIGHT_META[readiness.traffic_light].color}
              sx={{ height: 10, borderRadius: 1 }}
            />

            <Divider />

            <Box>
              <Typography variant="subtitle1" fontWeight={600} gutterBottom>
                Brechas Prioritarias ({readiness.gaps.length})
              </Typography>
              {readiness.gaps.length === 0 ? (
                <Alert severity="success">
                  Sin brechas pendientes. Tu OTEC cumple con todos los requisitos evaluados de NCh
                  2728:2015.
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

      {/* Quick KPI Snapshot */}
      <Paper variant="outlined" sx={{ p: 3 }}>
        <Stack
          direction="row"
          justifyContent="space-between"
          alignItems="center"
          sx={{ mb: 2 }}
        >
          <Typography variant="h6">Objetivos e Indicadores de Calidad ({currentYear})</Typography>
          <Button
            component={RouterLink}
            to="/app/indicadores"
            size="small"
            endIcon={<ArrowForwardIcon />}
          >
            Ver detalle
          </Button>
        </Stack>

        {kpisQuery.isLoading ? (
          <Stack direction="row" spacing={2} alignItems="center">
            <CircularProgress size={20} />
            <Typography variant="body2">Cargando indicadores…</Typography>
          </Stack>
        ) : kpisQuery.isError ? (
          <Alert severity="error">No se pudieron cargar los indicadores de calidad.</Alert>
        ) : kpis && kpis.kpis.length > 0 ? (
          <Box
            sx={{
              display: 'grid',
              gridTemplateColumns: { xs: '1fr', sm: 'repeat(2, 1fr)', md: 'repeat(5, 1fr)' },
              gap: 2,
            }}
          >
            {kpis.kpis.map((kpi) => (
              <Paper key={kpi.metric_key} variant="outlined" sx={{ p: 2 }}>
                <Stack spacing={1}>
                  <Typography variant="caption" color="text.secondary">
                    {kpi.name}
                  </Typography>
                  <Typography variant="h5" fontWeight={700}>
                    {kpi.actual_value != null ? `${kpi.actual_value.toFixed(1)}%` : 'S/D'}
                  </Typography>
                  <Stack direction="row" justifyContent="space-between" alignItems="center">
                    <Typography variant="caption" color="text.secondary">
                      Meta {kpi.operator === 'gte' ? '≥' : '≤'} {kpi.target_value}%
                    </Typography>
                    <Chip
                      size="small"
                      label={kpi.status}
                      color={TRAFFIC_LIGHT_META[kpi.status].color}
                    />
                  </Stack>
                </Stack>
              </Paper>
            ))}
          </Box>
        ) : (
          <Alert severity="info">
            Aún no hay objetivos de calidad configurados para {currentYear}. Completa el Onboarding o
            revisa la sección de Indicadores.
          </Alert>
        )}
      </Paper>
    </Stack>
  );
}
