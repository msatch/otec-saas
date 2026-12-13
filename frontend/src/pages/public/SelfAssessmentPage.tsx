import { useMemo, useState } from 'react';
import { Link as RouterLink } from 'react-router-dom';
import { useMutation, useQuery } from '@tanstack/react-query';
import {
  Alert,
  Box,
  Button,
  Checkbox,
  Chip,
  Divider,
  FormControlLabel,
  FormGroup,
  LinearProgress,
  List,
  ListItem,
  ListItemText,
  Paper,
  Stack,
  Step,
  StepLabel,
  Stepper,
  TextField,
  ToggleButton,
  ToggleButtonGroup,
  Typography,
} from '@mui/material';
import DownloadOutlinedIcon from '@mui/icons-material/DownloadOutlined';
import ArrowForwardIcon from '@mui/icons-material/ArrowForward';
import ArrowBackIcon from '@mui/icons-material/ArrowBack';
import CheckCircleOutlineIcon from '@mui/icons-material/CheckCircleOutline';
import WarningAmberIcon from '@mui/icons-material/WarningAmber';
import ErrorOutlineIcon from '@mui/icons-material/ErrorOutline';
import RestartAltIcon from '@mui/icons-material/RestartAlt';
import { api } from '@/api/endpoints';
import { ApiError } from '@/api/client';
import {
  CLAUSE_LABELS,
  type ClauseNumber,
  type Modality,
  type SelfAssessmentAnswer,
  type SelfAssessmentQuestion,
  type SelfAssessmentResult,
  type TrafficLight,
} from '@/domain/nch2728';
import { formatRut, isValidRut } from '@/domain/rut';
import {
  SELF_ASSESSMENT_ANSWER_OPTIONS,
  SELF_ASSESSMENT_FALLBACK_QUESTIONS,
} from '@/domain/selfAssessment';
import { TRAFFIC_LIGHT_DISPLAY } from '@/domain/statusLabels';
import { SectionSkeleton } from '@/components/ui/LoadingSkeleton';
import { monoSx, tabularSx, tokens } from '@/theme/tokens';

const STEPS = [
  'Evaluación NCh 2728 (15 preguntas)',
  'Datos de tu OTEC',
  'Resultado e Informe PDF',
];

const CLAUSE_ORDER: ClauseNumber[] = [4, 5, 6, 7, 8, 9, 10];

const MODALITY_OPTIONS: Array<{ value: Modality; label: string }> = [
  { value: 'presencial', label: 'Presencial' },
  { value: 'sincronico', label: 'Sincrónico (Zoom / Teams)' },
  { value: 'elearning', label: 'E-learning Asincrónico' },
];

const ANSWER_LABELS: Record<SelfAssessmentAnswer, string> = {
  si: 'Sí, al día',
  parcial: 'Parcial / Desactualizado',
  no: 'No tenemos',
};

function generateIdempotencyKey(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `sa-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

function trafficIcon(light: TrafficLight) {
  if (light === 'verde') return <CheckCircleOutlineIcon color="success" sx={{ fontSize: 34 }} />;
  if (light === 'amarillo') return <WarningAmberIcon color="warning" sx={{ fontSize: 34 }} />;
  return <ErrorOutlineIcon color="error" sx={{ fontSize: 34 }} />;
}

export function SelfAssessmentPage() {
  const [activeStep, setActiveStep] = useState(0);
  const [answers, setAnswers] = useState<Record<string, SelfAssessmentAnswer>>({});

  // Lead form state
  const [otecName, setOtecName] = useState('');
  const [rut, setRut] = useState('');
  const [contactName, setContactName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [modalities, setModalities] = useState<Modality[]>(['presencial']);
  const [idempotencyKey, setIdempotencyKey] = useState<string>(() => generateIdempotencyKey());
  const [formError, setFormError] = useState<string | null>(null);

  // Result state
  const [result, setResult] = useState<SelfAssessmentResult | null>(null);

  const questionsQuery = useQuery({
    queryKey: ['public-self-assessment-questions'],
    queryFn: () => api.publicGetSelfAssessmentQuestions(),
    staleTime: 10 * 60_000,
    retry: false,
  });

  const questions: SelfAssessmentQuestion[] = useMemo(() => {
    if (questionsQuery.data?.questions && questionsQuery.data.questions.length > 0) {
      return questionsQuery.data.questions;
    }
    return SELF_ASSESSMENT_FALLBACK_QUESTIONS;
  }, [questionsQuery.data]);

  const groupedQuestions = useMemo(() => {
    return CLAUSE_ORDER.map((clause) => ({
      clause,
      title: CLAUSE_LABELS[clause],
      items: questions.filter((q) => q.clause === clause),
    })).filter((g) => g.items.length > 0);
  }, [questions]);

  const answeredCount = questions.filter((q) => Boolean(answers[q.id])).length;
  const totalQuestions = questions.length;
  const allAnswered = totalQuestions > 0 && answeredCount === totalQuestions;
  const progressPct = totalQuestions > 0 ? Math.round((answeredCount / totalQuestions) * 100) : 0;

  const rutValid = rut.trim().length > 0 && isValidRut(rut);
  const emailValid = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim());

  const submitMutation = useMutation({
    mutationFn: () =>
      api.publicSubmitSelfAssessment({
        otec_name: otecName.trim(),
        rut: formatRut(rut),
        contact_name: contactName.trim(),
        email: email.trim(),
        phone: phone.trim() || null,
        modalities,
        answers,
        idempotency_key: idempotencyKey,
      }),
    onSuccess: (data) => {
      setFormError(null);
      setResult(data);
      setActiveStep(2);
    },
    onError: (err) => {
      if (err instanceof ApiError) {
        if (err.status === 429 || err.code === 'RATE_LIMITED') {
          setFormError(
            'Has alcanzado el límite temporal de envíos (10 cada 15 minutos). Intenta nuevamente en unos minutos.',
          );
          return;
        }
        setFormError(err.message);
        return;
      }
      setFormError('No se pudo procesar tu autodiagnóstico. Intenta nuevamente.');
    },
  });

  const handleToggleModality = (mod: Modality) => {
    setModalities((prev) =>
      prev.includes(mod) ? prev.filter((item) => item !== mod) : [...prev, mod],
    );
  };

  const handleLeadSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    if (!otecName.trim() || !contactName.trim()) {
      setFormError('Ingresa el nombre del OTEC y el nombre de contacto.');
      return;
    }
    if (!rutValid) {
      setFormError('El RUT del OTEC ingresado no es válido (verificación módulo 11).');
      return;
    }
    if (!emailValid) {
      setFormError('Ingresa un correo electrónico válido.');
      return;
    }
    if (modalities.length === 0) {
      setFormError('Selecciona al menos una modalidad que dicta tu OTEC.');
      return;
    }
    submitMutation.mutate();
  };

  const handleRestart = () => {
    setAnswers({});
    setResult(null);
    setFormError(null);
    setIdempotencyKey(generateIdempotencyKey());
    setActiveStep(0);
  };

  const pdfHref = result
    ? api.getSelfAssessmentReportPdfUrl(result.report_pdf_url || result.report_token)
    : '#';

  return (
    <Box maxWidth={860} mx="auto">
      <Stack spacing={3}>
        {/* Header */}
        <Box>
          <Typography variant="h4" component="h1" gutterBottom>
            Autodiagnóstico NCh 2728: ¿Qué respaldos necesitas revisar?
          </Typography>
          <Typography variant="body1" color="text.secondary" sx={{ maxWidth: '68ch' }}>
            Responde 15 preguntas sobre las cláusulas 4 a 10 y descarga tu Informe de Brechas en PDF.
            El puntaje se basa en tus respuestas. No verifica documentos ni certifica el cumplimiento de la norma.
          </Typography>
        </Box>

        <Stepper activeStep={activeStep} alternativeLabel>
          {STEPS.map((label) => (
            <Step key={label}>
              <StepLabel>{label}</StepLabel>
            </Step>
          ))}
        </Stepper>

        {/* STEP 1: 15-Question Interactive Assessment */}
        {activeStep === 0 && (
          <Stack spacing={2.5}>
            <Paper
              variant="outlined"
              sx={{
                p: 2,
                position: 'sticky',
                top: 0,
                zIndex: 10,
                bgcolor: tokens.colors.surface,
              }}
            >
              <Stack spacing={1}>
                <Stack direction="row" justifyContent="space-between" alignItems="center">
                  <Typography variant="subtitle2">Progreso del autodiagnóstico</Typography>
                  <Chip
                    size="small"
                    color={allAnswered ? 'success' : 'primary'}
                    label={`${answeredCount}/${totalQuestions} respondidas`}
                  />
                </Stack>
                <LinearProgress
                  variant="determinate"
                  value={progressPct}
                  color={allAnswered ? 'success' : 'primary'}
                />
              </Stack>
            </Paper>

            {questionsQuery.isLoading ? (
              <SectionSkeleton lines={5} />
            ) : (
              groupedQuestions.map((group) => (
                <Paper key={group.clause} variant="outlined" sx={{ overflow: 'hidden' }}>
                  <Stack
                    direction="row"
                    spacing={1.25}
                    alignItems="center"
                    sx={{
                      px: { xs: 2, sm: 2.5 },
                      py: 1.75,
                      bgcolor: tokens.colors.surfaceSubtle,
                      borderBottom: `1px solid ${tokens.colors.border}`,
                    }}
                  >
                    <Chip size="small" color="primary" label={`Cláusula ${group.clause}`} />
                    <Typography variant="h6">{group.title}</Typography>
                  </Stack>

                  <Stack divider={<Divider />}>
                    {group.items.map((q) => {
                      const currentVal = answers[q.id] ?? null;
                      return (
                        <Box key={q.id} sx={{ p: { xs: 2, sm: 2.5 } }}>
                          <Stack
                            direction={{ xs: 'column', sm: 'row' }}
                            justifyContent="space-between"
                            alignItems={{ xs: 'flex-start', sm: 'center' }}
                            spacing={1}
                            sx={{ mb: 1.5 }}
                          >
                            <Typography variant="body1" fontWeight={500} sx={{ maxWidth: '65ch' }}>
                              {q.prompt}
                            </Typography>
                            <Chip
                              size="small"
                              variant="outlined"
                              label={`${q.weight} pts`}
                              sx={{ flexShrink: 0 }}
                            />
                          </Stack>

                          <ToggleButtonGroup
                            exclusive
                            fullWidth
                            size="small"
                            aria-label={q.prompt}
                            value={currentVal}
                            onChange={(_, val: SelfAssessmentAnswer | null) => {
                              if (val) {
                                setAnswers((prev) => ({ ...prev, [q.id]: val }));
                              }
                            }}
                          >
                            {SELF_ASSESSMENT_ANSWER_OPTIONS.map((opt) => (
                              <ToggleButton
                                key={opt.value}
                                value={opt.value}
                                color={opt.color}
                                sx={{ py: 0.85 }}
                              >
                                {opt.label}
                              </ToggleButton>
                            ))}
                          </ToggleButtonGroup>
                        </Box>
                      );
                    })}
                  </Stack>
                </Paper>
              ))
            )}

            <Stack
              direction={{ xs: 'column', sm: 'row' }}
              justifyContent="space-between"
              alignItems={{ xs: 'stretch', sm: 'center' }}
              spacing={1.5}
              sx={{ pt: 0.5 }}
            >
              <Typography variant="body2" color="text.secondary">
                {allAnswered
                  ? '¡Todas las preguntas respondidas! Continúa para obtener tu puntaje e informe PDF.'
                  : `Te faltan ${totalQuestions - answeredCount} preguntas por responder.`}
              </Typography>
              <Button
                variant="contained"
                size="large"
                endIcon={<ArrowForwardIcon />}
                disabled={!allAnswered}
                onClick={() => setActiveStep(1)}
              >
                Continuar a mis datos
              </Button>
            </Stack>
          </Stack>
        )}

        {/* STEP 2: Lead Capture Form */}
        {activeStep === 1 && (
          <Paper variant="outlined" sx={{ p: { xs: 2.5, sm: 3.5 } }}>
            <Box component="form" onSubmit={handleLeadSubmit} noValidate>
              <Stack spacing={2.5}>
                <Box>
                  <Typography variant="h5">
                    Datos de tu OTEC para generar el Informe PDF
                  </Typography>
                  <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>
                    Personalizaremos tu Informe de Brechas NCh 2728:2015 con el nombre y RUT de tu
                    OTEC.
                  </Typography>
                </Box>

                <Divider />

                <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
                  <TextField
                    label="Nombre o Razón Social del OTEC"
                    placeholder="Ej: Capacitación Pacífico SpA"
                    value={otecName}
                    onChange={(e) => setOtecName(e.target.value)}
                    required
                    fullWidth
                  />
                  <TextField
                    label="RUT del OTEC"
                    placeholder="76.123.456-K"
                    value={rut}
                    onChange={(e) => setRut(e.target.value)}
                    onBlur={() => {
                      if (rut.trim().length >= 2) setRut(formatRut(rut));
                    }}
                    error={rut.trim().length > 0 && !rutValid}
                    helperText={
                      rut.trim().length > 0 && !rutValid
                        ? 'RUT inválido (verificación módulo 11)'
                        : 'Ej: 76.123.456-K'
                    }
                    InputProps={{ sx: monoSx }}
                    required
                    fullWidth
                  />
                </Stack>

                <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
                  <TextField
                    label="Nombre de contacto"
                    placeholder="Ej: Carolina Muñoz"
                    value={contactName}
                    onChange={(e) => setContactName(e.target.value)}
                    required
                    fullWidth
                  />
                  <TextField
                    label="Correo electrónico laboral"
                    type="email"
                    placeholder="contacto@tuotec.cl"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    error={email.trim().length > 0 && !emailValid}
                    helperText={
                      email.trim().length > 0 && !emailValid ? 'Ingresa un correo válido' : ''
                    }
                    required
                    fullWidth
                  />
                </Stack>

                <TextField
                  label="Teléfono o WhatsApp (opcional)"
                  placeholder="+56 9 8765 4321"
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  fullWidth
                />

                <Box>
                  <Typography variant="subtitle2" sx={{ mb: 0.75 }}>
                    Modalidades que dicta tu OTEC
                  </Typography>
                  <FormGroup row>
                    {MODALITY_OPTIONS.map((mod) => (
                      <FormControlLabel
                        key={mod.value}
                        control={
                          <Checkbox
                            checked={modalities.includes(mod.value)}
                            onChange={() => handleToggleModality(mod.value)}
                          />
                        }
                        label={mod.label}
                      />
                    ))}
                  </FormGroup>
                </Box>

                {formError && <Alert severity="error">{formError}</Alert>}

                <Divider />

                <Stack direction="row" justifyContent="space-between" spacing={2}>
                  <Button
                    variant="outlined"
                    startIcon={<ArrowBackIcon />}
                    onClick={() => setActiveStep(0)}
                  >
                    Volver a preguntas
                  </Button>
                  <Button
                    type="submit"
                    variant="contained"
                    size="large"
                    disabled={submitMutation.isPending}
                  >
                    {submitMutation.isPending
                      ? 'Calculando informe…'
                      : 'Obtener puntaje e informe PDF'}
                  </Button>
                </Stack>
              </Stack>
            </Box>
          </Paper>
        )}

        {/* STEP 3: Instant Score & Gap Report (zero eyebrows, zero nested cards) */}
        {activeStep === 2 && result && (
          <Stack spacing={3}>
            <Paper variant="outlined" sx={{ p: { xs: 2.5, sm: 3.5 } }}>
              <Stack spacing={2.5}>
                <Stack
                  direction={{ xs: 'column', sm: 'row' }}
                  justifyContent="space-between"
                  alignItems={{ xs: 'flex-start', sm: 'center' }}
                  spacing={2}
                >
                  <Stack direction="row" spacing={1.5} alignItems="flex-start">
                    <Box sx={{ pt: 0.25 }}>{trafficIcon(result.traffic_light)}</Box>
                    <Box>
                      <Typography variant="h4" sx={tabularSx}>
                        Semáforo NCh 2728: {result.total_score}% ({result.total_score}/100)
                      </Typography>
                      <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>
                        {result.risk_label}
                      </Typography>
                      <Typography variant="caption" color="text.secondary" display="block" sx={{ mt: 0.25 }}>
                        {result.otec_name} ·{' '}
                        <Typography component="span" variant="caption" sx={monoSx}>
                          RUT {result.rut}
                        </Typography>
                      </Typography>
                    </Box>
                  </Stack>

                  <Chip
                    label={TRAFFIC_LIGHT_DISPLAY[result.traffic_light].label}
                    color={TRAFFIC_LIGHT_DISPLAY[result.traffic_light].color}
                  />
                </Stack>

                <LinearProgress
                  variant="determinate"
                  value={Math.min(100, Math.max(0, result.total_score))}
                  color={TRAFFIC_LIGHT_DISPLAY[result.traffic_light].color}
                  sx={{ height: 8 }}
                />

                <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5}>
                  <Button
                    variant="contained"
                    size="large"
                    component="a"
                    href={pdfHref}
                    download={`autodiagnostico-nch2728-${result.rut.replace(/[^0-9kK]/g, '')}.pdf`}
                    startIcon={<DownloadOutlinedIcon />}
                  >
                    Descargar Informe de Brechas (PDF)
                  </Button>
                  <Button
                    variant="outlined"
                    size="large"
                    component={RouterLink}
                    to="/onboarding"
                    endIcon={<ArrowForwardIcon />}
                  >
                    Probar Folio OTEC gratis por 14 días (2 cursos)
                  </Button>
                </Stack>
              </Stack>
            </Paper>

            {/* Clause-by-Clause Breakdown — Unified hairline grid */}
            <Paper variant="outlined" sx={{ overflow: 'hidden' }}>
              <Box sx={{ px: { xs: 2.5, sm: 3 }, py: 2 }}>
                <Typography variant="h6">
                  Desglose por Cláusula NCh 2728:2015 (Cláusulas 4–10)
                </Typography>
              </Box>
              <Divider />
              <Box
                sx={{
                  display: 'grid',
                  gridTemplateColumns: { xs: '1fr', sm: 'repeat(2, 1fr)', md: 'repeat(4, 1fr)' },
                  gap: '1px',
                  bgcolor: tokens.colors.border,
                }}
              >
                {result.clause_scores.map((cs) => {
                  const csColor = TRAFFIC_LIGHT_DISPLAY[cs.status].color;
                  return (
                    <Box
                      key={cs.clause}
                      sx={{
                        bgcolor: tokens.colors.surface,
                        p: 2,
                        display: 'flex',
                        flexDirection: 'column',
                        justifyContent: 'space-between',
                        gap: 1,
                      }}
                    >
                      <Box>
                        <Stack direction="row" justifyContent="space-between" alignItems="center">
                          <Typography variant="subtitle2">Cláusula {cs.clause}</Typography>
                          <Chip
                            size="small"
                            label={`${cs.score}/${cs.max_score}`}
                            color={csColor}
                          />
                        </Stack>
                        <Typography
                          variant="caption"
                          color="text.secondary"
                          display="block"
                          sx={{ mt: 0.5 }}
                        >
                          {cs.title}
                        </Typography>
                      </Box>
                      <Stack spacing={0.5}>
                        <LinearProgress
                          variant="determinate"
                          value={Math.min(100, Math.max(0, cs.pct))}
                          color={csColor}
                          sx={{ height: 6 }}
                        />
                        <Typography variant="caption" fontWeight={600} sx={tabularSx}>
                          {cs.pct}% declarado
                        </Typography>
                      </Stack>
                    </Box>
                  );
                })}
              </Box>
            </Paper>

            {/* Prioritized Gaps List */}
            <Paper variant="outlined" sx={{ p: { xs: 2.5, sm: 3 } }}>
              <Typography variant="h6" sx={{ mb: 1.5 }}>
                Brechas Prioritarias Detectadas ({result.gaps.length})
              </Typography>
              {result.gaps.length === 0 ? (
                <Alert severity="success">
                  Respondiste «Sí» a las 15 preguntas. Comprueba cada respuesta con un respaldo vigente.
                </Alert>
              ) : (
                <List dense disablePadding>
                  {result.gaps.map((gap, idx) => (
                    <ListItem
                      key={`${gap.question_id}-${idx}`}
                      divider={idx < result.gaps.length - 1}
                      sx={{ px: 0, py: 1.5, alignItems: 'flex-start' }}
                    >
                      <ListItemText
                        primary={gap.recommendation}
                        primaryTypographyProps={{ fontWeight: 500 }}
                        secondary={`Cláusula ${gap.clause}: ${CLAUSE_LABELS[gap.clause]} · Respuesta: ${ANSWER_LABELS[gap.answer]}`}
                      />
                      <Chip
                        size="small"
                        label={gap.severity === 'high' ? 'Prioridad Alta' : 'Prioridad Media'}
                        color={gap.severity === 'high' ? 'error' : 'warning'}
                        sx={{ ml: 1.5, flexShrink: 0 }}
                      />
                    </ListItem>
                  ))}
                </List>
              )}
            </Paper>

            <Box textAlign="center">
              <Button variant="text" startIcon={<RestartAltIcon />} onClick={handleRestart}>
                Realizar un nuevo autodiagnóstico
              </Button>
            </Box>
          </Stack>
        )}
      </Stack>
    </Box>
  );
}
