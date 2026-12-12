import type { SxProps, Theme } from '@mui/material/styles';

/**
 * OTEC Al Día — Quality Command Center Design Tokens
 * Grounded in FOUNDATION.md Section 5:
 * - Crisp neutral surfaces (#FFFFFF / #F8FAFC) + subtle secondary neutral layer (#F1F5F9)
 * - Deep slate/navy typography (#0F172A) for live auditor screen-shares
 * - High-contrast semantic audit-readiness colors (Emerald / Amber / Coral, all >= 4.5:1)
 * - Self-hosted IBM Plex Sans + IBM Plex Mono with tabular numerals
 */
export const tokens = {
  colors: {
    canvas: '#F8FAFC',
    surface: '#FFFFFF',
    surfaceSubtle: '#F1F5F9',
    surfaceHover: '#F8FAFC',
    border: '#E2E8F0',
    borderStrong: '#CBD5E1',

    ink: '#0F172A',
    inkSecondary: '#475569',
    inkMuted: '#64748B', // >= 4.54:1 on #F8FAFC and 4.76:1 on #FFFFFF

    brand: {
      main: '#1E40AF', // 8.72:1 with #FFFFFF
      dark: '#1E3A8A',
      light: '#EFF6FF',
      border: '#BFDBFE',
      contrastText: '#FFFFFF',
    },

    // Emerald Green — Compliant / Vigente / Habilitado / Verde
    emerald: {
      main: '#047857', // 5.48:1 with #FFFFFF
      dark: '#065F46', // 7.60:1 on #ECFDF5
      light: '#ECFDF5',
      border: '#A7F3D0',
      contrastText: '#FFFFFF',
    },

    // Amber — Expiring Soon / Pending Evidence / Amarillo
    amber: {
      main: '#B45309', // 5.02:1 with #FFFFFF
      dark: '#92400E', // 6.80:1 on #FFFBEB
      light: '#FFFBEB',
      border: '#FDE68A',
      contrastText: '#FFFFFF',
    },

    // Coral Red — Missing Required Record / Overdue Action / Rojo
    coral: {
      main: '#BE123C', // 6.34:1 with #FFFFFF
      dark: '#9F1239', // 7.90:1 on #FFF1F2
      light: '#FFF1F2',
      border: '#FECDD3',
      contrastText: '#FFFFFF',
    },

    // Slate Sky — Read-Only Portal / In Progress / Informational
    info: {
      main: '#0369A1', // 5.93:1 with #FFFFFF
      dark: '#075985', // 7.45:1 on #F0F9FF
      light: '#F0F9FF',
      border: '#BAE6FD',
      contrastText: '#FFFFFF',
    },
  },

  fonts: {
    sans: '"IBM Plex Sans", -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif',
    mono: '"IBM Plex Mono", ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace',
  },

  radii: {
    sm: 6,
    md: 8,
    lg: 10,
  },

  shadows: {
    none: 'none',
    card: '0 1px 2px rgba(15, 23, 42, 0.04)',
    elevated:
      '0 12px 32px -6px rgba(15, 23, 42, 0.14), 0 4px 10px -2px rgba(15, 23, 42, 0.06)',
  },

  motion: {
    fast: '150ms cubic-bezier(0.16, 1, 0.3, 1)',
    normal: '200ms cubic-bezier(0.16, 1, 0.3, 1)',
  },
} as const;

/** Reusable sx for monospace identifiers (RUT, Código SENCE, códigos SGC, diplomas, URLs). */
export const monoSx: SxProps<Theme> = {
  fontFamily: tokens.fonts.mono,
  fontVariantNumeric: 'tabular-nums',
  letterSpacing: '-0.01em',
};

/** Reusable sx for tabular numeric KPIs, scores, UF/CLP prices, and dates. */
export const tabularSx: SxProps<Theme> = {
  fontVariantNumeric: 'tabular-nums',
};
