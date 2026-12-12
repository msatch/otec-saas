import { useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import { useMutation, useQuery } from '@tanstack/react-query';
import {
  Alert,
  Box,
  Button,
  Chip,
  LinearProgress,
  Paper,
  Stack,
  TextField,
  Typography,
} from '@mui/material';
import CheckCircleIcon from '@mui/icons-material/CheckCircle';
import UploadFileIcon from '@mui/icons-material/UploadFile';
import { api } from '@/api/endpoints';
import { ApiError } from '@/api/client';
import type { RelatorDocType } from '@/domain/nch2728';

const DOC_SLOTS: {
  type: RelatorDocType;
  label: string;
  helper: string;
  required: boolean;
}[] = [
  {
    type: 'cv',
    label: 'Currículum Vitae',
    helper: 'CV actualizado en PDF o imagen (máx. 10 MB).',
    required: true,
  },
  {
    type: 'degrees',
    label: 'Títulos y Certificaciones',
    helper: 'Copia de título profesional, técnico o certificaciones de especialidad.',
    required: true,
  },
  {
    type: 'contract',
    label: 'Contrato o Convenio Firmado',
    helper: 'Contrato de prestación de servicios o convenio con el OTEC.',
    required: true,
  },
  {
    type: 'reuf',
    label: 'Registro REUF / Especialidad (Opcional)',
    helper: 'Respaldo REUF o acreditación adicional si aplica.',
    required: false,
  },
];

function getErrorMessage(err: unknown): string {
  if (err instanceof ApiError) {
    if (err.status === 410) return 'Este enlace mágico ha expirado. Solicita uno nuevo al OTEC.';
    if (err.status === 404) return 'Enlace no encontrado o inválido.';
    return err.message;
  }
  if (err instanceof Error) return err.message;
  return 'Ocurrió un error inesperado.';
}

export function RelatorUploadPage() {
  const { uploadToken = '' } = useParams<{ uploadToken: string }>();

  const [email, setEmail] = useState('');
  const [whatsapp, setWhatsapp] = useState('');
  const [specialtiesText, setSpecialtiesText] = useState('');
  const [uploadedKeys, setUploadedKeys] = useState<Partial<Record<RelatorDocType, string>>>({});
  const [uploadingSlot, setUploadingSlot] = useState<RelatorDocType | null>(null);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [completed, setCompleted] = useState(false);

  const infoQuery = useQuery({
    queryKey: ['public-relator-upload', uploadToken],
    queryFn: () => api.publicGetRelatorUpload(uploadToken),
    enabled: Boolean(uploadToken),
    retry: false,
  });

  useEffect(() => {
    const data = infoQuery.data;
    if (!data) return;
    setEmail(data.email ?? '');
    setWhatsapp(data.whatsapp_phone ?? '');
    setSpecialtiesText((data.specialties ?? []).join(', '));
  }, [infoQuery.data]);

  const completeMutation = useMutation({
    mutationFn: () => {
      const specialties = specialtiesText
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      return api.publicCompleteRelatorUpload(uploadToken, {
        email: email.trim() || null,
        whatsapp_phone: whatsapp.trim() || null,
        specialties,
        cv_key: uploadedKeys.cv ?? null,
        degrees_key: uploadedKeys.degrees ?? null,
        contract_key: uploadedKeys.contract ?? null,
        reuf_key: uploadedKeys.reuf ?? null,
      });
    },
    onSuccess: () => setCompleted(true),
    onError: (err) => setUploadError(getErrorMessage(err)),
  });

  const handleFileChange = async (docType: RelatorDocType, file: File) => {
    setUploadError(null);
    setUploadingSlot(docType);
    try {
      const presign = await api.publicPresignRelatorUpload(uploadToken, {
        doc_type: docType,
        filename: file.name,
        content_type: file.type || 'application/pdf',
      });
      const res = await fetch(presign.url, {
        method: 'PUT',
        headers: { 'Content-Type': file.type || 'application/pdf' },
        body: file,
      });
      if (!res.ok) {
        throw new Error('No se pudo subir el archivo. Verifica tu conexión e intenta nuevamente.');
      }
      setUploadedKeys((prev) => ({ ...prev, [docType]: presign.key }));
    } catch (err) {
      setUploadError(getErrorMessage(err));
    } finally {
      setUploadingSlot(null);
    }
  };

  if (infoQuery.isLoading) {
    return (
      <Box maxWidth={640} mx="auto" p={3}>
        <LinearProgress />
      </Box>
    );
  }

  if (infoQuery.isError || !infoQuery.data) {
    return (
      <Box maxWidth={640} mx="auto" p={3}>
        <Alert severity="error">{getErrorMessage(infoQuery.error)}</Alert>
      </Box>
    );
  }

  const info = infoQuery.data;

  if (completed) {
    return (
      <Box maxWidth={640} mx="auto" p={3}>
        <Paper variant="outlined" sx={{ p: 4, textAlign: 'center' }}>
          <Stack spacing={2} alignItems="center">
            <CheckCircleIcon color="success" sx={{ fontSize: 56 }} />
            <Typography variant="h5" fontWeight={600}>
              ¡Antecedentes recibidos correctamente!
            </Typography>
            <Typography variant="body2" color="text.secondary">
              Gracias, <strong>{info.full_name}</strong>. Tu carpeta de relator en{' '}
              <strong>{info.otec_legal_name}</strong> ha sido actualizada conforme a NCh 2728.
            </Typography>
          </Stack>
        </Paper>
      </Box>
    );
  }

  const hasExisting = (type: RelatorDocType): boolean => {
    if (type === 'cv') return info.has_cv;
    if (type === 'degrees') return info.has_degrees;
    if (type === 'contract') return info.has_contract;
    return info.has_reuf;
  };

  return (
    <Box maxWidth={680} mx="auto" p={{ xs: 2, sm: 3 }}>
      <Stack spacing={3}>
        <Paper variant="outlined" sx={{ p: 3 }}>
          <Typography variant="overline" color="text.secondary">
            Portal de Carga de Antecedentes — NCh 2728
          </Typography>
          <Typography variant="h5" fontWeight={600}>
            {info.otec_legal_name}
          </Typography>
          <Typography variant="body2" color="text.secondary" mt={0.5}>
            Hola <strong>{info.full_name}</strong> (RUT {info.rut}). Completa tus datos y adjunta
            los respaldos solicitados para mantener tu carpeta de relator habilitada.
          </Typography>
        </Paper>

        {uploadError && (
          <Alert severity="error" onClose={() => setUploadError(null)}>
            {uploadError}
          </Alert>
        )}

        <Paper variant="outlined" sx={{ p: 3 }}>
          <Stack spacing={2}>
            <Typography variant="subtitle1" fontWeight={600}>
              1. Datos de Contacto y Especialidades
            </Typography>
            <TextField
              label="Correo Electrónico"
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              fullWidth
            />
            <TextField
              label="WhatsApp / Teléfono"
              value={whatsapp}
              onChange={(e) => setWhatsapp(e.target.value)}
              placeholder="+56912345678"
              fullWidth
            />
            <TextField
              label="Especialidades (separadas por coma)"
              value={specialtiesText}
              onChange={(e) => setSpecialtiesText(e.target.value)}
              fullWidth
            />
          </Stack>
        </Paper>

        <Paper variant="outlined" sx={{ p: 3 }}>
          <Stack spacing={2}>
            <Typography variant="subtitle1" fontWeight={600}>
              2. Documentación de Competencia
            </Typography>
            {DOC_SLOTS.map((slot) => {
              const newlyUploaded = Boolean(uploadedKeys[slot.type]);
              const alreadyOnFile = hasExisting(slot.type);
              const isUploading = uploadingSlot === slot.type;

              return (
                <Paper key={slot.type} variant="outlined" sx={{ p: 2 }}>
                  <Stack
                    direction={{ xs: 'column', sm: 'row' }}
                    justifyContent="space-between"
                    alignItems={{ xs: 'flex-start', sm: 'center' }}
                    spacing={1.5}
                  >
                    <Box>
                      <Stack direction="row" spacing={1} alignItems="center">
                        <Typography variant="body1" fontWeight={600}>
                          {slot.label}
                        </Typography>
                        {newlyUploaded ? (
                          <Chip size="small" color="success" label="Subido" />
                        ) : alreadyOnFile ? (
                          <Chip size="small" color="info" label="Ya registrado" />
                        ) : slot.required ? (
                          <Chip size="small" color="warning" label="Pendiente" />
                        ) : (
                          <Chip size="small" label="Opcional" />
                        )}
                      </Stack>
                      <Typography variant="caption" color="text.secondary">
                        {slot.helper}
                      </Typography>
                    </Box>

                    <Button
                      component="label"
                      size="small"
                      variant={newlyUploaded ? 'outlined' : 'contained'}
                      startIcon={<UploadFileIcon />}
                      disabled={uploadingSlot !== null}
                    >
                      {isUploading
                        ? 'Subiendo…'
                        : newlyUploaded || alreadyOnFile
                          ? 'Reemplazar'
                          : 'Subir Archivo'}
                      <input
                        type="file"
                        hidden
                        accept=".pdf,.png,.jpg,.jpeg"
                        onChange={(e) => {
                          const file = e.target.files?.[0];
                          if (file) void handleFileChange(slot.type, file);
                          e.target.value = '';
                        }}
                      />
                    </Button>
                  </Stack>
                </Paper>
              );
            })}
          </Stack>
        </Paper>

        <Button
          variant="contained"
          size="large"
          disabled={uploadingSlot !== null || completeMutation.isPending}
          onClick={() => completeMutation.mutate()}
        >
          {completeMutation.isPending ? 'Enviando antecedentes…' : 'Guardar y Enviar al OTEC'}
        </Button>
      </Stack>
    </Box>
  );
}
