import {
  Alert,
  Box,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Divider,
  Stack,
  Typography,
} from '@mui/material';
import PrintOutlinedIcon from '@mui/icons-material/PrintOutlined';
import { QrCodeBox } from '@/components/QrCodeBox';
import type { DiplomaPayload } from '@/domain/nch2728';
import { displaySx, monoSx, tokens } from '@/theme/tokens';

export interface DiplomaPrintDialogProps {
  open: boolean;
  diplomas: DiplomaPayload[];
  onClose: () => void;
}

export function DiplomaPrintDialog({ open, diplomas, onClose }: DiplomaPrintDialogProps) {
  const handlePrint = () => {
    window.print();
  };

  return (
    <Dialog open={open} onClose={onClose} maxWidth="md" fullWidth>
      <DialogTitle className="no-print">Diplomas Emitidos ({diplomas.length})</DialogTitle>
      <DialogContent dividers>
        {diplomas.length === 0 ? (
          <Alert severity="info">
            No hay participantes aprobados elegibles para emitir diploma en esta ejecución.
          </Alert>
        ) : (
          <Stack spacing={3}>
            {diplomas.map((d) => {
              const verifyAbsoluteUrl = d.verify_url.startsWith('http')
                ? d.verify_url
                : `${window.location.origin}${d.verify_url}`;
              return (
                <Box
                  key={d.diploma_code}
                  sx={{
                    p: { xs: 3, sm: 5 },
                    bgcolor: tokens.colors.surface,
                    border: `2px solid ${tokens.colors.ink}`,
                    borderRadius: `${tokens.radii.md}px`,
                    pageBreakAfter: 'always',
                  }}
                >
                  <Stack spacing={2.5} alignItems="center" textAlign="center">
                    <Box>
                      <Typography variant="subtitle1" fontWeight={700}>
                        {d.otec_brand_name || d.otec_legal_name}
                      </Typography>
                      <Typography variant="caption" color="text.secondary">
                        {d.otec_legal_name} ·{' '}
                        <Typography component="span" variant="caption" sx={monoSx}>
                          RUT {d.otec_rut}
                        </Typography>{' '}
                        · Organismo Técnico de Capacitación (OTEC)
                      </Typography>
                    </Box>

                    <Divider flexItem />

                    <Typography variant="h4" sx={{ ...displaySx, pt: 0.5 }}>
                      Certificado de Aprobación
                    </Typography>

                    <Typography variant="body2" color="text.secondary">
                      Se certifica que
                    </Typography>

                    <Box>
                      <Typography variant="h4" fontWeight={700}>
                        {d.participant_name}
                      </Typography>
                      <Typography variant="body2" color="text.secondary" sx={monoSx}>
                        RUT {d.participant_rut}
                      </Typography>
                    </Box>

                    <Typography variant="body2" color="text.secondary">
                      ha aprobado satisfactoriamente el curso de capacitación:
                    </Typography>

                    <Box>
                      <Typography variant="h5" fontWeight={600}>
                        {d.course_name}
                      </Typography>
                      <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>
                        Duración: {d.duration_hours} horas cronológicas
                        {d.sence_code ? ` · Código SENCE: ${d.sence_code}` : ''}
                      </Typography>
                      <Typography variant="body2" color="text.secondary">
                        Realizado desde el {d.starts_on}
                        {d.ends_on ? ` al ${d.ends_on}` : ''}
                      </Typography>
                    </Box>

                    <Stack
                      direction={{ xs: 'column', sm: 'row' }}
                      spacing={4}
                      alignItems="center"
                      justifyContent="space-around"
                      width="100%"
                      pt={2}
                    >
                      <Box textAlign="center">
                        <Divider sx={{ width: 200, mb: 1, borderColor: tokens.colors.ink }} />
                        <Typography variant="body2" fontWeight={600}>
                          {d.director_name || 'Dirección OTEC'}
                        </Typography>
                        <Typography variant="caption" color="text.secondary">
                          Representante Legal / Director
                        </Typography>
                      </Box>

                      <Box>
                        <QrCodeBox
                          value={verifyAbsoluteUrl}
                          label={`Código: ${d.diploma_code}`}
                          size={120}
                        />
                      </Box>
                    </Stack>
                  </Stack>
                </Box>
              );
            })}
          </Stack>
        )}
      </DialogContent>
      <DialogActions className="no-print">
        <Button onClick={onClose}>Cerrar</Button>
        {diplomas.length > 0 && (
          <Button variant="contained" startIcon={<PrintOutlinedIcon />} onClick={handlePrint}>
            Imprimir / Guardar PDF
          </Button>
        )}
      </DialogActions>
    </Dialog>
  );
}
