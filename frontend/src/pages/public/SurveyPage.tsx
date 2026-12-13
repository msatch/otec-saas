import { useState } from 'react';
import { Link as RouterLink, useParams } from 'react-router-dom';
import { useMutation, useQuery } from '@tanstack/react-query';
import {
  Alert,
  Box,
  Button,
  Divider,
  Paper,
  Rating,
  Stack,
  TextField,
  Typography,
} from '@mui/material';
import VerifiedIcon from '@mui/icons-material/Verified';
import { api } from '@/api/endpoints';
import { formatRut, isValidRut } from '@/domain/rut';
import type { SurveySubmitResult } from '@/domain/nch2728';
import { SectionSkeleton } from '@/components/ui/LoadingSkeleton';
import { monoSx, tabularSx } from '@/theme/tokens';

export function SurveyPage() {
  const { surveyToken = '' } = useParams<{ surveyToken: string }>();

  // Participant ratings
  const [instructorMastery, setInstructorMastery] = useState<number | null>(5);
  const [contentRelevance, setContentRelevance] = useState<number | null>(5);
  const [materialsPlatform, setMaterialsPlatform] = useState<number | null>(5);
  const [logistics, setLogistics] = useState<number | null>(5);

  // Corporate client ratings
  const [overallQuality, setOverallQuality] = useState<number | null>(5);
  const [coordination, setCoordination] = useState<number | null>(5);

  const [participantRut, setParticipantRut] = useState('');
  const [comment, setComment] = useState('');
  const [result, setResult] = useState<SurveySubmitResult | null>(null);
  const [formError, setFormError] = useState<string | null>(null);

  const infoQuery = useQuery({
    queryKey: ['public-survey', surveyToken],
    queryFn: () => api.publicGetSurvey(surveyToken),
    enabled: Boolean(surveyToken),
    retry: false,
  });

  const submitMutation = useMutation({
    mutationFn: () => {
      const info = infoQuery.data!;
      const scores =
        info.respondent_type === 'participant'
          ? {
              instructor_mastery: instructorMastery ?? 5,
              content_relevance: contentRelevance ?? 5,
              materials_platform: materialsPlatform ?? 5,
              logistics: logistics ?? 5,
            }
          : {
              overall_quality: overallQuality ?? 5,
              coordination: coordination ?? 5,
            };

      return api.publicSubmitSurvey(surveyToken, {
        scores,
        comment: comment.trim() || null,
        participant_rut:
          info.respondent_type === 'participant' && participantRut.trim()
            ? formatRut(participantRut)
            : null,
      });
    },
    onSuccess: (data) => {
      setResult(data);
      setFormError(null);
    },
    onError: (err: Error) => {
      setFormError(err.message || 'No se pudo enviar la encuesta. Intenta nuevamente.');
    },
  });

  const info = infoQuery.data;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!info) return;

    if (info.respondent_type === 'participant') {
      if (!instructorMastery || !contentRelevance || !materialsPlatform || !logistics) {
        setFormError('Por favor califica todas las dimensiones con 1 a 5 estrellas.');
        return;
      }
      if (participantRut.trim() && !isValidRut(participantRut)) {
        setFormError('El RUT ingresado no es válido. Ejemplo: 12.345.678-5.');
        return;
      }
    } else if (!overallQuality || !coordination) {
      setFormError('Por favor califica todas las dimensiones con 1 a 5 estrellas.');
      return;
    }

    setFormError(null);
    submitMutation.mutate();
  };

  if (infoQuery.isLoading) {
    return (
      <Box maxWidth={560} mx="auto">
        <SectionSkeleton lines={4} />
      </Box>
    );
  }

  return (
    <Box maxWidth={560} mx="auto">
      <Paper variant="outlined" sx={{ p: { xs: 2.5, sm: 3.5 } }}>
        {infoQuery.isError || !info ? (
          <Alert severity="error">
            Este enlace de encuesta no es válido o ha expirado. Solicita un nuevo enlace al OTEC.
          </Alert>
        ) : result ? (
          <Stack spacing={2.5} alignItems="center" textAlign="center">
            <VerifiedIcon color="success" sx={{ fontSize: 44 }} />
            <Typography variant="h5">
              ¡Gracias por responder la Encuesta de Satisfacción!
            </Typography>
            <Typography variant="body2" color="text.secondary" sx={tabularSx}>
              Tu evaluación para <strong>{info.course_name}</strong> fue registrada correctamente
              (promedio {result.overall_score}/5).
            </Typography>
            {result.unlocked_diploma_code && (
              <Alert severity="success" sx={{ width: '100%', textAlign: 'left' }}>
                <Stack spacing={1.5}>
                  <Typography variant="body2">
                    ¡Tu diploma ha sido desbloqueado! Código:{' '}
                    <Typography component="strong" variant="body2" sx={monoSx}>
                      {result.unlocked_diploma_code}
                    </Typography>
                  </Typography>
                  <Button
                    component={RouterLink}
                    to={`/verificar/${result.unlocked_diploma_code}`}
                    variant="contained"
                    color="success"
                    fullWidth
                  >
                    Descargar / Verificar Diploma
                  </Button>
                </Stack>
              </Alert>
            )}
          </Stack>
        ) : (
          <Box component="form" onSubmit={handleSubmit}>
            <Stack spacing={2.5}>
              <Box>
                <Typography variant="h5" component="h1">
                  Encuesta de Satisfacción
                </Typography>
                <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>
                  <strong>{info.otec_legal_name}</strong> · Curso: <strong>{info.course_name}</strong>{' '}
                  ({info.starts_on}
                  {info.ends_on ? ` al ${info.ends_on}` : ''})
                  {info.relator_name ? ` · Relator: ${info.relator_name}` : ''}
                </Typography>
              </Box>

              <Divider />

              {formError && <Alert severity="error">{formError}</Alert>}

              {info.respondent_type === 'participant' ? (
                <Stack spacing={2} divider={<Divider />}>
                  <Box>
                    <Typography variant="subtitle2" sx={{ mb: 0.5 }}>
                      Dominio y claridad del Relator
                    </Typography>
                    <Rating
                      name="instructor-mastery"
                      value={instructorMastery}
                      onChange={(_, v) => setInstructorMastery(v)}
                      size="large"
                    />
                  </Box>
                  <Box>
                    <Typography variant="subtitle2" sx={{ mb: 0.5 }}>
                      Relevancia y utilidad de los contenidos
                    </Typography>
                    <Rating
                      name="content-relevance"
                      value={contentRelevance}
                      onChange={(_, v) => setContentRelevance(v)}
                      size="large"
                    />
                  </Box>
                  <Box>
                    <Typography variant="subtitle2" sx={{ mb: 0.5 }}>
                      Materiales y plataforma / sala
                    </Typography>
                    <Rating
                      name="materials-platform"
                      value={materialsPlatform}
                      onChange={(_, v) => setMaterialsPlatform(v)}
                      size="large"
                    />
                  </Box>
                  <Box>
                    <Typography variant="subtitle2" sx={{ mb: 0.5 }}>
                      Logística, horarios y coordinación
                    </Typography>
                    <Rating
                      name="logistics"
                      value={logistics}
                      onChange={(_, v) => setLogistics(v)}
                      size="large"
                    />
                  </Box>

                  <TextField
                    label="Tu RUT (opcional)"
                    helperText={
                      info.unlock_diploma_on_survey
                        ? 'Ingresa tu RUT para consultar si tienes un diploma disponible. Responder la encuesta no acredita la aprobación del curso.'
                        : undefined
                    }
                    placeholder="12.345.678-5"
                    size="small"
                    value={participantRut}
                    onChange={(e) => setParticipantRut(e.target.value)}
                    onBlur={() => {
                      if (participantRut.trim()) setParticipantRut(formatRut(participantRut));
                    }}
                    InputProps={{ sx: monoSx }}
                    fullWidth
                  />
                </Stack>
              ) : (
                <Stack spacing={2} divider={<Divider />}>
                  <Box>
                    <Typography variant="subtitle2" sx={{ mb: 0.5 }}>
                      Calidad general del servicio de capacitación
                    </Typography>
                    <Rating
                      name="overall-quality"
                      value={overallQuality}
                      onChange={(_, v) => setOverallQuality(v)}
                      size="large"
                    />
                  </Box>
                  <Box>
                    <Typography variant="subtitle2" sx={{ mb: 0.5 }}>
                      Coordinación administrativa y SENCE/OTIC
                    </Typography>
                    <Rating
                      name="coordination"
                      value={coordination}
                      onChange={(_, v) => setCoordination(v)}
                      size="large"
                    />
                  </Box>
                </Stack>
              )}

              <TextField
                label="Comentarios o sugerencias (opcional)"
                multiline
                rows={3}
                value={comment}
                onChange={(e) => setComment(e.target.value)}
                fullWidth
              />

              <Button
                type="submit"
                variant="contained"
                size="large"
                disabled={submitMutation.isPending}
                fullWidth
              >
                {submitMutation.isPending ? 'Enviando…' : 'Enviar Encuesta'}
              </Button>
            </Stack>
          </Box>
        )}
      </Paper>
    </Box>
  );
}
