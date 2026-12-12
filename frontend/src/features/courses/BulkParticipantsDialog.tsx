import { useMemo, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import {
  Alert,
  Box,
  Button,
  Chip,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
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
import { api } from '@/api/endpoints';
import { ApiError } from '@/api/client';
import { formatRut, isValidRut } from '@/domain/rut';
import type { BulkParticipantRow } from '@/domain/nch2728';
import { monoSx, tabularSx, tokens } from '@/theme/tokens';

export interface ParsedParticipantPreview {
  row: number;
  full_name: string;
  rutRaw: string;
  rutFormatted: string;
  email: string | null;
  whatsapp_phone: string | null;
  valid: boolean;
  error: string | null;
}

/**
 * Parses pasted CSV / semicolon / tab-separated participant lines.
 * Expected column order: Nombre Completo, RUT, Email (opcional), WhatsApp (opcional).
 */
export function parseParticipantsText(raw: string): ParsedParticipantPreview[] {
  const lines = raw
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0);

  const results: ParsedParticipantPreview[] = [];
  const seenRuts = new Set<string>();

  lines.forEach((line, idx) => {
    const sep = line.includes('\t') ? '\t' : line.includes(';') ? ';' : ',';
    const cols = line.split(sep).map((c) => c.trim().replace(/^"|"$/g, ''));

    // Skip header row if detected
    if (
      idx === 0 &&
      cols.length >= 2 &&
      cols[0].toLowerCase().includes('nombre') &&
      cols[1].toLowerCase().includes('rut')
    ) {
      return;
    }

    const fullName = cols[0] ?? '';
    const rutRaw = cols[1] ?? '';
    const email = cols[2] ? cols[2] : null;
    const whatsapp = cols[3] ? cols[3] : null;
    const rutFormatted = rutRaw ? formatRut(rutRaw) : '';

    let error: string | null = null;
    if (!fullName) {
      error = 'Falta el nombre completo';
    } else if (!rutRaw || !isValidRut(rutRaw)) {
      error = 'RUT chileno inválido (módulo 11)';
    } else if (seenRuts.has(rutFormatted)) {
      error = 'RUT duplicado en la nómina';
    }

    if (!error) {
      seenRuts.add(rutFormatted);
    }

    results.push({
      row: idx + 1,
      full_name: fullName,
      rutRaw,
      rutFormatted,
      email,
      whatsapp_phone: whatsapp,
      valid: error === null,
      error,
    });
  });

  return results;
}

export interface BulkParticipantsDialogProps {
  open: boolean;
  runId: string;
  onClose: () => void;
}

export function BulkParticipantsDialog({ open, runId, onClose }: BulkParticipantsDialogProps) {
  const queryClient = useQueryClient();
  const [rawText, setRawText] = useState('');

  const parsed = useMemo(() => parseParticipantsText(rawText), [rawText]);
  const validRows: BulkParticipantRow[] = useMemo(
    () =>
      parsed
        .filter((p) => p.valid)
        .map((p) => ({
          full_name: p.full_name,
          rut: p.rutFormatted,
          email: p.email,
          whatsapp_phone: p.whatsapp_phone,
        })),
    [parsed],
  );
  const invalidCount = parsed.length - validRows.length;

  const importMutation = useMutation({
    mutationFn: () => api.bulkImportParticipants(runId, { participants: validRows }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['course-run', runId] });
      void queryClient.invalidateQueries({ queryKey: ['course-run-participants', runId] });
      setRawText('');
      onClose();
    },
  });

  const handleClose = () => {
    if (importMutation.isPending) return;
    importMutation.reset();
    onClose();
  };

  return (
    <Dialog open={open} onClose={handleClose} maxWidth="md" fullWidth>
      <DialogTitle>Importar Nómina de Participantes (CSV / Pegar)</DialogTitle>
      <DialogContent dividers>
        <Stack spacing={2.5}>
          <Typography variant="body2" color="text.secondary">
            Pega una línea por participante separada por coma, punto y coma o tabulación en el
            orden: <strong>Nombre Completo, RUT, Email (opcional), WhatsApp (opcional)</strong>.
          </Typography>

          <TextField
            label="Nómina de participantes"
            multiline
            minRows={5}
            fullWidth
            value={rawText}
            onChange={(e) => setRawText(e.target.value)}
            InputProps={{ sx: { fontFamily: tokens.fonts.mono, fontSize: '0.84375rem' } }}
            placeholder={
              'Juan Pérez Soto, 12.345.678-5, juan@empresa.cl, +56912345678\nMaría González, 11.111.111-1, maria@empresa.cl'
            }
          />

          {importMutation.isError && (
            <Alert severity="error">
              {importMutation.error instanceof ApiError
                ? importMutation.error.message
                : 'No se pudo importar la nómina.'}
            </Alert>
          )}

          {parsed.length > 0 && (
            <Box>
              <Stack direction="row" spacing={1} alignItems="center" mb={1.25} flexWrap="wrap">
                <Typography variant="subtitle2">Vista previa de validación RUT:</Typography>
                <Chip size="small" color="success" label={`${validRows.length} válidos`} />
                {invalidCount > 0 && (
                  <Chip
                    size="small"
                    color="error"
                    label={`${invalidCount} con error (se omitirán)`}
                  />
                )}
              </Stack>

              <TableContainer
                sx={{
                  maxHeight: 240,
                  border: `1px solid ${tokens.colors.border}`,
                  borderRadius: `${tokens.radii.sm}px`,
                }}
              >
                <Table size="small" stickyHeader>
                  <TableHead>
                    <TableRow>
                      <TableCell>Fila</TableCell>
                      <TableCell>Nombre</TableCell>
                      <TableCell>RUT</TableCell>
                      <TableCell>Estado</TableCell>
                    </TableRow>
                  </TableHead>
                  <TableBody>
                    {parsed.map((item) => (
                      <TableRow key={`${item.row}-${item.rutRaw}`}>
                        <TableCell sx={tabularSx}>{item.row}</TableCell>
                        <TableCell>{item.full_name || '—'}</TableCell>
                        <TableCell sx={monoSx}>
                          {item.rutFormatted || item.rutRaw || '—'}
                        </TableCell>
                        <TableCell>
                          {item.valid ? (
                            <Chip size="small" color="success" label="Válido" />
                          ) : (
                            <Chip size="small" color="error" label={item.error ?? 'Inválido'} />
                          )}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </TableContainer>
            </Box>
          )}
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={handleClose} disabled={importMutation.isPending}>
          Cancelar
        </Button>
        <Button
          variant="contained"
          disabled={validRows.length === 0 || importMutation.isPending}
          onClick={() => importMutation.mutate()}
        >
          {importMutation.isPending
            ? 'Importando…'
            : `Importar ${validRows.length} participante${validRows.length === 1 ? '' : 's'}`}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
