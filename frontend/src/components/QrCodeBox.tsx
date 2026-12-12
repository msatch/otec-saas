import { useEffect, useState } from 'react';
import { Box, Button, Stack, Typography } from '@mui/material';
import ContentCopyIcon from '@mui/icons-material/ContentCopy';
import CheckIcon from '@mui/icons-material/Check';
import QRCode from 'qrcode';

export interface QrCodeBoxProps {
  value: string;
  label?: string;
  size?: number;
}

export function QrCodeBox({ value, label, size = 180 }: QrCodeBoxProps) {
  const [dataUrl, setDataUrl] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    let cancelled = false;
    QRCode.toDataURL(value, { width: size, margin: 1 })
      .then((url) => {
        if (!cancelled) setDataUrl(url);
      })
      .catch(() => {
        if (!cancelled) setDataUrl(null);
      });
    return () => {
      cancelled = true;
    };
  }, [value, size]);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Clipboard API may be unavailable in non-HTTPS contexts
    }
  };

  return (
    <Stack spacing={1} alignItems="center">
      {label && (
        <Typography variant="subtitle2" color="text.secondary">
          {label}
        </Typography>
      )}
      {dataUrl ? (
        <Box
          component="img"
          src={dataUrl}
          alt={label ? `Código QR: ${label}` : 'Código QR'}
          sx={{ width: size, height: size, border: '1px solid', borderColor: 'divider', borderRadius: 1 }}
        />
      ) : (
        <Box
          sx={{
            width: size,
            height: size,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            border: '1px solid',
            borderColor: 'divider',
            borderRadius: 1,
          }}
        >
          <Typography variant="caption" color="text.secondary">
            Generando QR…
          </Typography>
        </Box>
      )}
      <Button
        size="small"
        variant="outlined"
        startIcon={copied ? <CheckIcon /> : <ContentCopyIcon />}
        onClick={handleCopy}
      >
        {copied ? 'Enlace copiado' : 'Copiar enlace'}
      </Button>
    </Stack>
  );
}
