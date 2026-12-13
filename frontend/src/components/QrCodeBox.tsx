import { useEffect, useState } from 'react';
import { Box, Button, Skeleton, Stack, Typography } from '@mui/material';
import ContentCopyIcon from '@mui/icons-material/ContentCopy';
import CheckIcon from '@mui/icons-material/Check';
import QRCode from 'qrcode';
import { tokens } from '@/theme/tokens';

export interface QrCodeBoxProps {
  value: string;
  label?: string;
  size?: number;
}

export function QrCodeBox({ value, label, size = 176 }: QrCodeBoxProps) {
  const [dataUrl, setDataUrl] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    let cancelled = false;
    QRCode.toDataURL(value, {
      width: size,
      margin: 2,
      color: { dark: tokens.colors.ink, light: '#FFFFFF' },
    })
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
    <Stack spacing={1.25} alignItems="center">
      {dataUrl ? (
        <Box
          component="img"
          src={dataUrl}
          alt={label ? `Código QR: ${label}` : 'Código QR'}
          sx={{
            width: size,
            height: size,
            p: 1,
            bgcolor: '#FFFFFF',
            border: `1px solid ${tokens.colors.border}`,
            borderRadius: `${tokens.radii.md}px`,
          }}
        />
      ) : (
        <Skeleton
          variant="rounded"
          width={size}
          height={size}
          sx={{ borderRadius: `${tokens.radii.md}px` }}
        />
      )}
      {label && (
        <Typography variant="subtitle2" color="text.primary" textAlign="center">
          {label}
        </Typography>
      )}
      <Button
        size="small"
        variant="outlined"
        className="no-print"
        startIcon={copied ? <CheckIcon color="success" /> : <ContentCopyIcon />}
        onClick={handleCopy}
      >
        {copied ? 'Enlace copiado' : 'Copiar enlace'}
      </Button>
    </Stack>
  );
}
