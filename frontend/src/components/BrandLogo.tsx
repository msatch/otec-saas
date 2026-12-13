import { Box, type SxProps, type Theme } from '@mui/material';

export type BrandLogoVariant = 'full' | 'inverse' | 'ink' | 'symbol';

export interface BrandLogoProps {
  variant?: BrandLogoVariant;
  height?: number;
  alt?: string;
  sx?: SxProps<Theme>;
}

const VARIANT_META: Record<BrandLogoVariant, { src: string; aspectRatio: number }> = {
  full: { src: '/brand/folio-otec.svg', aspectRatio: 443.288 / 94 },
  inverse: { src: '/brand/inverso.svg', aspectRatio: 443.288 / 94 },
  ink: { src: '/brand/tinta.svg', aspectRatio: 443.288 / 94 },
  symbol: { src: '/brand/simbolo.svg', aspectRatio: 86 / 94 },
};

export function BrandLogo({
  variant = 'full',
  height = 24,
  alt = 'Folio OTEC',
  sx,
}: BrandLogoProps) {
  const { src, aspectRatio } = VARIANT_META[variant];
  const width = Math.round(height * aspectRatio);

  return (
    <Box
      component="img"
      src={src}
      alt={alt}
      width={width}
      height={height}
      sx={[
        {
          display: 'block',
          height,
          width: 'auto',
          flexShrink: 0,
        },
        ...(Array.isArray(sx) ? sx : sx ? [sx] : []),
      ]}
    />
  );
}
