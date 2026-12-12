import {
  Alert,
  Box,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Divider,
  Paper,
  Stack,
  Typography,
} from '@mui/material';
import PrintIcon from '@mui/icons-material/Print';
import { QrCodeBox } from '@/components/QrCodeBox';
import type { DiplomaPayload } from '@/domain/nch2728';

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
      <DialogTitle>
        Diplomas Emitidos ({diplomas.length})
      </DialogTitle>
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
                <Paper
                  key={d.diploma_code}
                  variant="outlined"
                  sx={{
                    p: 4,
                    pageBreakAfter: 'always',
                    borderWidth: 2,
                  }}
                >
                  <Stack spacing={2.5} alignItems="center" textAlign="center">
                    <Box>
                      <Typography variant="h6" fontWeight={700}>
                        {d.otec_brand_name || d.otec_legal_name}
                      </Typography>
                      <Typography variant="caption" color="text.secondary">
                        {d.otec_legal_name} · RUT {d.otec_rut} · Organismo Técnico de Capacitación
                        (OTEC)
                      </Typography>
                    </Box>

                    <Divider flexItem />

                    <Typography variant="overline" letterSpacing={2}>
                      Certificado de Aprobación
                    </Typography>

                    <Typography variant="body1">Se certifica que</Typography>

                    <Box>
                      <Typography variant="h5" fontWeight={700}>
                        {d.participant_name}
                      </Typography>
                      <Typography variant="body2" color="text.secondary">
                        RUT {d.participant_rut}
                      </Typography>
                    </Box>

                    <Typography variant="body1">
                      ha aprobado satisfactoriamente el curso de capacitación:
                    </Typography>

                    <Box>
                      <Typography variant="h6" fontWeight={600}>
                        {d.course_name}
                      </Typography>
                      <Typography variant="body2" color="text.secondary">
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
                        <Divider sx={{ width: 200, mb: 1 }} />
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
                </Paper>
              );
            })}
          </Stack>
        )}
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>Cerrar</Button>
        {diplomas.length > 0 && (
          <Button variant="contained" startIcon={<PrintIcon />} onClick={handlePrint}>
            Imprimir / Guardar PDF
          </Button>
        )}
      </DialogActions>
    </Dialog>
  );
}
