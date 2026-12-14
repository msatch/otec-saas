import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Alert,
  Box,
  Button,
  Checkbox,
  Divider,
  FormControl,
  FormControlLabel,
  FormGroup,
  FormLabel,
  InputLabel,
  LinearProgress,
  MenuItem,
  Paper,
  Select,
  Stack,
  Step,
  StepLabel,
  Stepper,
  Switch,
  TextField,
  Typography,
} from '@mui/material';
import CheckCircleOutlineIcon from '@mui/icons-material/CheckCircleOutline';
import { api } from '@/api/endpoints';
import { ApiError } from '@/api/client';
import type { Modality, TeamSize } from '@/domain/nch2728';
import { PageHeader } from '@/components/ui/PageHeader';
import { tokens } from '@/theme/tokens';

const STEPS = [
  'Modalidades y Operación SENCE',
  'Auditoría y Certificadora',
  'Marca y Firma del Director',
];

const MODALITY_OPTIONS: { value: Modality; label: string; helper: string }[] = [
  {
    value: 'presencial',
    label: 'Presencial',
    helper: 'Cursos en sala o instalaciones del cliente (asistencia firmada o LCE).',
  },
  {
    value: 'sincronico',
    label: 'Sincrónico (En vivo online)',
    helper: 'Clases en vivo por Zoom/Teams/Meet con control de asistencia SIRA/LCE.',
  },
  {
    value: 'elearning',
    label: 'E-Learning (Asincrónico)',
    helper: 'Cursos autoinstruccionales en plataforma LMS con trazabilidad de avance.',
  },
];

const TEAM_SIZE_OPTIONS: { value: TeamSize; label: string }[] = [
  { value: '1-5', label: '1 a 5 personas' },
  { value: '6-15', label: '6 a 15 personas' },
  { value: '16-50', label: '16 a 50 personas' },
  { value: '50+', label: 'Más de 50 personas' },
];

const CERTIFYING_BODIES = ['AENOR', 'Bureau Veritas', 'SGS', 'Applus+', 'TÜV Rheinland', 'Otro'];

function getErrorMessage(err: unknown): string {
  if (err instanceof ApiError) return err.message;
  if (err instanceof Error) return err.message;
  return 'Ocurrió un error inesperado. Intenta nuevamente.';
}

export function OnboardingPage() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  const [activeStep, setActiveStep] = useState(0);
  const [modalities, setModalities] = useState<Modality[]>(['presencial']);
  const [teamSize, setTeamSize] = useState<TeamSize>('1-5');
  const [usesFranquicia, setUsesFranquicia] = useState(true);
  const [certifyingBody, setCertifyingBody] = useState('Bureau Veritas');
  const [nextAuditDate, setNextAuditDate] = useState('');
  const [brandName, setBrandName] = useState('');
  const [directorName, setDirectorName] = useState('');
  const [validationError, setValidationError] = useState<string | null>(null);

  const orgQuery = useQuery({
    queryKey: ['organization', 'current'],
    queryFn: () => api.getCurrentOrganization(),
  });

  useEffect(() => {
    const org = orgQuery.data;
    if (!org) return;
    if (org.modalities && org.modalities.length > 0) setModalities(org.modalities);
    if (org.team_size) setTeamSize(org.team_size as TeamSize);
    setUsesFranquicia(org.uses_franquicia_tributaria);
    if (org.certifying_body) setCertifyingBody(org.certifying_body);
    if (org.next_audit_date) setNextAuditDate(org.next_audit_date);
    if (org.brand_name) setBrandName(org.brand_name);
    if (org.director_name) setDirectorName(org.director_name);
  }, [orgQuery.data]);

  const completeMutation = useMutation({
    mutationFn: () =>
      api.completeOnboarding({
        modalities,
        team_size: teamSize,
        uses_franquicia_tributaria: usesFranquicia,
        certifying_body: certifyingBody || null,
        next_audit_date: nextAuditDate || null,
        brand_name: brandName.trim() || null,
        director_name: directorName.trim() || null,
        logo_key: orgQuery.data?.logo_key ?? null,
        director_signature_key: orgQuery.data?.director_signature_key ?? null,
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['organization'] });
      void queryClient.invalidateQueries({ queryKey: ['sgc-documents'] });
      void queryClient.invalidateQueries({ queryKey: ['readiness'] });
      navigate('/sgc');
    },
  });

  const toggleModality = (mod: Modality) => {
    setValidationError(null);
    setModalities((prev) => (prev.includes(mod) ? prev.filter((m) => m !== mod) : [...prev, mod]));
  };

  const handleNext = () => {
    setValidationError(null);
    if (activeStep === 0 && modalities.length === 0) {
      setValidationError('Debes seleccionar al menos una modalidad de capacitación.');
      return;
    }
    setActiveStep((s) => Math.min(s + 1, STEPS.length - 1));
  };

  const handleBack = () => {
    setValidationError(null);
    setActiveStep((s) => Math.max(s - 1, 0));
  };

  const handleFinish = () => {
    setValidationError(null);
    if (modalities.length === 0) {
      setValidationError('Debes seleccionar al menos una modalidad de capacitación.');
      setActiveStep(0);
      return;
    }
    completeMutation.mutate();
  };

  return (
    <Box maxWidth={780} mx="auto">
      <Stack spacing={3}>
        <PageHeader
          title="Configuración Inicial de tu OTEC (NCh 2728:2015)"
          subtitle="Completa 3 pasos breves para generar tu Kit Base del SGC (Lista Maestra de documentos y objetivos de calidad) adaptado a tus modalidades reales."
        />

        {orgQuery.isLoading && <LinearProgress />}
        {orgQuery.isError && (
          <Alert severity="warning">
            No se pudo cargar el perfil actual del OTEC ({getErrorMessage(orgQuery.error)}). Puedes
            completar los datos manualmente.
          </Alert>
        )}

        <Paper variant="outlined" sx={{ p: { xs: 2.5, sm: 3.5 } }}>
          <Alert
            severity="info"
            sx={{ mb: 2 }}
            action={<Button onClick={() => navigate('/')}>Ver diagnóstico</Button>}
          >
            Puedes revisar ahora las brechas de tu OTEC y completar la configuración más adelante.
          </Alert>
          <Stepper activeStep={activeStep} alternativeLabel sx={{ mb: 3.5 }}>
            {STEPS.map((label) => (
              <Step key={label}>
                <StepLabel>{label}</StepLabel>
              </Step>
            ))}
          </Stepper>

          <Divider sx={{ mb: 3 }} />

          {validationError && (
            <Alert severity="error" sx={{ mb: 2.5 }}>
              {validationError}
            </Alert>
          )}

          {completeMutation.isError && (
            <Alert severity="error" sx={{ mb: 2.5 }}>
              {getErrorMessage(completeMutation.error)}
            </Alert>
          )}

          {activeStep === 0 && (
            <Stack spacing={3}>
              <FormControl component="fieldset">
                <FormLabel
                  component="legend"
                  sx={{ fontWeight: 600, color: 'text.primary', mb: 1.25 }}
                >
                  1. ¿Qué modalidades de capacitación imparte tu OTEC?
                </FormLabel>
                <FormGroup sx={{ gap: 1.25 }}>
                  {MODALITY_OPTIONS.map((opt) => {
                    const selected = modalities.includes(opt.value);
                    return (
                      <Box
                        key={opt.value}
                        sx={{
                          px: 2,
                          py: 1.25,
                          borderRadius: `${tokens.radii.sm}px`,
                          border: `1px solid ${
                            selected ? tokens.colors.brand.border : tokens.colors.border
                          }`,
                          bgcolor: selected ? tokens.colors.brand.light : tokens.colors.canvas,
                          transition: `background-color ${tokens.motion.fast}, border-color ${tokens.motion.fast}`,
                        }}
                      >
                        <FormControlLabel
                          sx={{ m: 0, width: '100%', alignItems: 'flex-start' }}
                          control={
                            <Checkbox
                              checked={selected}
                              onChange={() => toggleModality(opt.value)}
                              sx={{ pt: 0.5 }}
                            />
                          }
                          label={
                            <Box sx={{ ml: 0.5 }}>
                              <Typography variant="body1" fontWeight={600}>
                                {opt.label}
                              </Typography>
                              <Typography variant="caption" color="text.secondary">
                                {opt.helper}
                              </Typography>
                            </Box>
                          }
                        />
                      </Box>
                    );
                  })}
                </FormGroup>
              </FormControl>

              <FormControl fullWidth>
                <InputLabel id="team-size-label">Tamaño del equipo administrativo</InputLabel>
                <Select
                  labelId="team-size-label"
                  label="Tamaño del equipo administrativo"
                  value={teamSize}
                  onChange={(e) => setTeamSize(e.target.value as TeamSize)}
                >
                  {TEAM_SIZE_OPTIONS.map((opt) => (
                    <MenuItem key={opt.value} value={opt.value}>
                      {opt.label}
                    </MenuItem>
                  ))}
                </Select>
              </FormControl>

              <FormControlLabel
                control={
                  <Switch
                    checked={usesFranquicia}
                    onChange={(e) => setUsesFranquicia(e.target.checked)}
                  />
                }
                label="Operamos con Franquicia Tributaria SENCE y/o OTIC"
              />
            </Stack>
          )}

          {activeStep === 1 && (
            <Stack spacing={3}>
              <FormControl fullWidth>
                <InputLabel id="certifying-body-label">Organismo Certificador (INN)</InputLabel>
                <Select
                  labelId="certifying-body-label"
                  label="Organismo Certificador (INN)"
                  value={certifyingBody}
                  onChange={(e) => setCertifyingBody(e.target.value)}
                >
                  {CERTIFYING_BODIES.map((body) => (
                    <MenuItem key={body} value={body}>
                      {body}
                    </MenuItem>
                  ))}
                </Select>
              </FormControl>

              <TextField
                label="Fecha de próxima Auditoría de Seguimiento / Recertificación"
                type="date"
                value={nextAuditDate}
                onChange={(e) => setNextAuditDate(e.target.value)}
                InputLabelProps={{ shrink: true }}
                helperText="Se usará para calcular la cuenta regresiva en el Semáforo de Auditoría."
                fullWidth
              />
            </Stack>
          )}

          {activeStep === 2 && (
            <Stack spacing={3}>
              <TextField
                label="Nombre de Fantasía / Marca del OTEC"
                value={brandName}
                onChange={(e) => setBrandName(e.target.value)}
                placeholder="Ej: CapacitaChile OTEC"
                helperText="Aparecerá en tus diplomas emitidos y portales públicos."
                fullWidth
              />

              <TextField
                label="Nombre del Director / Representante Legal"
                value={directorName}
                onChange={(e) => setDirectorName(e.target.value)}
                placeholder="Ej: María Pérez González"
                helperText="Se incluirá en los diplomas y en la Política de Calidad (Cláusula 5)."
                fullWidth
              />

              <Alert severity="info" icon={<CheckCircleOutlineIcon />}>
                Al finalizar, generaremos automáticamente tus 7 documentos base del SGC (POL-01,
                MTZ-01, PRO-01 a PRO-05) en estado borrador y los 5 objetivos de calidad del año.
              </Alert>
            </Stack>
          )}

          <Divider sx={{ mt: 3.5, mb: 2.5 }} />

          <Stack direction="row" justifyContent="space-between">
            <Button
              variant="outlined"
              disabled={activeStep === 0 || completeMutation.isPending}
              onClick={handleBack}
            >
              Anterior
            </Button>
            {activeStep < STEPS.length - 1 ? (
              <Button variant="contained" onClick={handleNext}>
                Siguiente
              </Button>
            ) : (
              <Button
                variant="contained"
                color="primary"
                onClick={handleFinish}
                disabled={completeMutation.isPending}
              >
                {completeMutation.isPending ? 'Generando Kit SGC…' : 'Completar y Generar SGC'}
              </Button>
            )}
          </Stack>
        </Paper>
      </Stack>
    </Box>
  );
}
