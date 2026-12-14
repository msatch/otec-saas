import { Link as RouterLink } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import {
  Alert,
  Box,
  Button,
  Chip,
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
import RocketLaunchOutlinedIcon from '@mui/icons-material/RocketLaunchOutlined';
import AddIcon from '@mui/icons-material/Add';
import FactCheckOutlinedIcon from '@mui/icons-material/FactCheckOutlined';
import InsightsOutlinedIcon from '@mui/icons-material/InsightsOutlined';
import { api } from '@/api/endpoints';
import { CLAUSE_LABELS, type TrafficLight } from '@/domain/nch2728';
import { TRAFFIC_LIGHT_DISPLAY } from '@/domain/statusLabels';
import { PageHeader } from '@/components/ui/PageHeader';
import { EmptyState } from '@/components/ui/EmptyState';
import { SectionSkeleton } from '@/components/ui/LoadingSkeleton';
import { tabularSx, tokens } from '@/theme/tokens';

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
    <Stack spacing={3.5}>
      <PageHeader
        title="Panel Operacional OTEC"
        subtitle={`Estado de cumplimiento NCh 2728:2015 e indicadores de calidad del año ${currentYear}.`}
        actions={
          <>
            <Button
              component={RouterLink}
              to="/onboarding"
              variant="outlined"
              size="small"
              startIcon={<RocketLaunchOutlinedIcon />}
            >
              Configuración inicial
            </Button>
            <Button
              component={RouterLink}
              to="/cursos"
              variant="outlined"
              size="small"
              startIcon={<AddIcon />}
            >
              Nuevo Curso
            </Button>
            <Button
              component={RouterLink}
              to="/auditoria"
              variant="contained"
              size="small"
              startIcon={<FactCheckOutlinedIcon />}
            >
              Modo Auditoría
            </Button>
          </>
        }
      />

      {readiness?.gaps[0] && (
        <Paper variant="outlined" sx={{ p: 3, borderLeft: 4, borderLeftColor: 'primary.main' }}>
          <Stack
            direction={{ xs: 'column', sm: 'row' }}
            alignItems={{ sm: 'center' }}
            justifyContent="space-between"
            spacing={2}
          >
            <Box>
              <Typography variant="overline">
                Primera acción recomendada · Cláusula {readiness.gaps[0].clause}
              </Typography>
              <Typography variant="h6">{readiness.gaps[0].message}</Typography>
              <Typography variant="body2" color="text.secondary">
                Revisa la evidencia faltante. El semáforo se actualiza con los registros de tu OTEC.
              </Typography>
            </Box>
            <Button component={RouterLink} variant="contained" to={readiness.gaps[0].action_route}>
              Revisar brecha
            </Button>
          </Stack>
        </Paper>
      )}
      {/* Semáforo NCh 2728 */}
      {readinessQuery.isLoading ? (
        <SectionSkeleton lines={3} />
      ) : readinessQuery.isError ? (
        <Alert severity="error">
          No se pudo cargar el Semáforo NCh 2728. Recarga la página o verifica tu conexión.
        </Alert>
      ) : readiness ? (
        <Paper variant="outlined">
          <Box sx={{ p: { xs: 2.5, sm: 3 } }}>
            <Stack spacing={2}>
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

                <Stack
                  direction="row"
                  spacing={1.25}
                  alignItems="center"
                  flexWrap="wrap"
                  useFlexGap
                >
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
                color={TRAFFIC_LIGHT_DISPLAY[readiness.traffic_light].color}
                sx={{ height: 8 }}
              />
            </Stack>
          </Box>

          <Divider />

          <Box sx={{ p: { xs: 2.5, sm: 3 } }}>
            <Typography variant="subtitle1" sx={{ mb: 1.5 }}>
              {readiness.gaps.length === 1
                ? 'Una brecha prioritaria, indicada arriba'
                : readiness.gaps.length === 0
                  ? 'Brechas prioritarias'
                  : 'Otras brechas prioritarias (' + (readiness.gaps.length - 1) + ')'}
            </Typography>
            {readiness.gaps.length === 0 ? (
              <Alert severity="success">
                Sin brechas pendientes. Tu OTEC cumple con todos los requisitos evaluados de NCh
                2728:2015.
              </Alert>
            ) : (
              readiness.gaps.length > 1 && (
                <List
                  dense
                  disablePadding
                  sx={{
                    border: `1px solid ${tokens.colors.border}`,
                    borderRadius: `${tokens.radii.sm}px`,
                    overflow: 'hidden',
                  }}
                >
                  {readiness.gaps.slice(1).map((gap, idx) => (
                    <ListItemButton
                      key={`${gap.clause}-${idx}`}
                      component={RouterLink}
                      to={gap.action_route}
                      divider={idx < readiness.gaps.length - 2}
                      sx={{ py: 1.25, px: 2 }}
                    >
                      <ListItemText
                        primary={gap.message}
                        primaryTypographyProps={{ fontWeight: 500, color: 'text.primary' }}
                        secondary={`Cláusula ${gap.clause}: ${CLAUSE_LABELS[gap.clause]}`}
                      />
                      <Stack
                        direction="row"
                        spacing={1}
                        alignItems="center"
                        sx={{ ml: 2, flexShrink: 0 }}
                      >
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
              )
            )}
          </Box>
        </Paper>
      ) : null}

      {/* Quick KPI Snapshot — Unified hairline grid (no nested cards) */}
      {kpisQuery.isLoading ? (
        <SectionSkeleton lines={2} />
      ) : kpisQuery.isError ? (
        <Alert severity="error">No se pudieron cargar los indicadores de calidad.</Alert>
      ) : (
        <Paper variant="outlined" sx={{ overflow: 'hidden' }}>
          <Stack
            direction="row"
            justifyContent="space-between"
            alignItems="center"
            sx={{ px: { xs: 2.5, sm: 3 }, py: 2 }}
          >
            <Typography variant="h6">Objetivos e Indicadores de Calidad ({currentYear})</Typography>
            <Button
              component={RouterLink}
              to="/indicadores"
              size="small"
              endIcon={<ArrowForwardIcon />}
            >
              Ver detalle
            </Button>
          </Stack>

          <Divider />

          {kpis && kpis.kpis.length > 0 ? (
            <Box
              sx={{
                display: 'grid',
                gridTemplateColumns: {
                  xs: '1fr',
                  sm: 'repeat(2, 1fr)',
                  lg: `repeat(${Math.min(5, kpis.kpis.length)}, 1fr)`,
                },
                gap: '1px',
                bgcolor: tokens.colors.border,
              }}
            >
              {kpis.kpis.map((kpi) => {
                const statusMeta = TRAFFIC_LIGHT_DISPLAY[kpi.status];
                return (
                  <Box
                    key={kpi.metric_key}
                    sx={{
                      bgcolor: tokens.colors.surface,
                      p: 2.25,
                      display: 'flex',
                      flexDirection: 'column',
                      justifyContent: 'space-between',
                      gap: 1.5,
                    }}
                  >
                    <Typography variant="caption" color="text.secondary" sx={{ fontWeight: 500 }}>
                      {kpi.name}
                    </Typography>
                    <Typography variant="h4" sx={tabularSx}>
                      {kpi.actual_value != null ? `${kpi.actual_value.toFixed(1)}%` : 'S/D'}
                    </Typography>
                    <Stack
                      direction="row"
                      justifyContent="space-between"
                      alignItems="center"
                      spacing={1}
                    >
                      <Typography variant="caption" color="text.secondary" sx={tabularSx}>
                        Meta {kpi.operator === 'gte' ? '≥' : '≤'} {kpi.target_value}%
                      </Typography>
                      <Chip size="small" label={statusMeta.kpiLabel} color={statusMeta.color} />
                    </Stack>
                  </Box>
                );
              })}
            </Box>
          ) : (
            <EmptyState
              icon={<InsightsOutlinedIcon fontSize="small" />}
              title={`Sin objetivos de calidad configurados para ${currentYear}`}
              description="Completa el Onboarding de tu OTEC para generar automáticamente los 5 indicadores canónicos NCh 2728:2015."
              action={
                <Button component={RouterLink} to="/onboarding" variant="outlined" size="small">
                  Configurar en Onboarding
                </Button>
              }
              compact
            />
          )}
        </Paper>
      )}
    </Stack>
  );
}
