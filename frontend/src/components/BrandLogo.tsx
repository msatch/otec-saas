import { Box, type SxProps, type Theme } from '@mui/material';

export type BrandLogoVariant = 'full' | 'inverse' | 'ink' | 'symbol';

export interface BrandLogoProps {
  variant?: BrandLogoVariant;
  height?: number;
  alt?: string;
  sx?: SxProps<Theme>;
}

const PALETTE: Record<BrandLogoVariant, { tab: string; body: string; text: string }> = {
  full: { tab: '#AE4C29', body: '#102F38', text: '#102F38' },
  inverse: { tab: '#D47B56', body: '#F7F4EC', text: '#F7F4EC' },
  ink: { tab: '#102F38', body: '#102F38', text: '#102F38' },
  symbol: { tab: '#AE4C29', body: '#102F38', text: '#102F38' },
};

export function BrandLogo({
  variant = 'full',
  height = 24,
  alt = 'DOCOTEC',
  sx,
}: BrandLogoProps) {
  const colors = PALETTE[variant];
  const symbolWidth = Math.round(height * (86 / 94));

  return (
    <Box
      role="img"
      aria-label={alt}
      sx={[
        {
          display: 'inline-flex',
          alignItems: 'center',
          gap: `${Math.max(6, Math.round(height * 0.32))}px`,
          height,
          flexShrink: 0,
          userSelect: 'none',
          lineHeight: 1,
        },
        ...(Array.isArray(sx) ? sx : sx ? [sx] : []),
      ]}
    >
      <Box
        component="svg"
        viewBox="-2 -2 86 94"
        width={symbolWidth}
        height={height}
        aria-hidden="true"
        sx={{ display: 'block', height, width: 'auto', flexShrink: 0 }}
      >
        <path fill={colors.tab} d="M0 21V5Q0 0 5 0H33L43 9H80V21Z" />
        <path
          fill={colors.body}
          d="M0 28H46Q76 28 76 58Q76 88 46 88H0ZM20 44V72H45Q56 72 56 58Q56 44 45 44Z"
        />
      </Box>
      {variant !== 'symbol' && (
        <Box
          component="span"
          sx={{
            fontFamily: "'Source Serif 4', Georgia, serif",
            fontWeight: 600,
            fontSize: `${Math.round(height * 0.88)}px`,
            letterSpacing: '0.02em',
            color: colors.text,
            display: 'inline-flex',
            alignItems: 'baseline',
          }}
        >
          DOC
          <Box
            component="span"
            sx={{
              fontFamily: "'IBM Plex Sans', sans-serif",
              fontWeight: 700,
              fontSize: `${Math.round(height * 0.68)}px`,
              letterSpacing: '0.08em',
              ml: '1px',
            }}
          >
            OTEC
          </Box>
        </Box>
      )}
    </Box>
  );
}
