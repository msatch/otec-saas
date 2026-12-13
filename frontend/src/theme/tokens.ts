import type { SxProps, Theme } from '@mui/material/styles';

/**
 * Folio OTEC Design Tokens
 * Tinta (#102F38), Papel (#F7F4EC), Blanco (#FFFFFF), Petróleo (#125A65), y Cobre (#AE4C29).
 * Superficies planas, bordes de 1 px (#DBE0DB) y radios de 6 px.
 * Solo los menús y diálogos proyectan sombra (0 8px 24px rgb(16 47 56 / 12%)).
 */
export const tokens = {
  colors: {
    canvas: '#F7F4EC', // Papel — fondo general
    surface: '#FFFFFF', // Blanco — documentos y tarjetas
    surfaceSubtle: '#F1EFE6', // Papel sutil — encabezados de tabla y controles secundarios
    surfaceHover: '#F7F4EC',
    border: '#DBE0DB', // Divisor de 1 px
    borderStrong: '#C5CCC6',

    ink: '#102F38', // Tinta — texto principal y marca (14.3:1 sobre #FFFFFF)
    inkSecondary: '#50646A', // Texto secundario (6.3:1 sobre #FFFFFF, 5.7:1 sobre #F7F4EC)
    inkMuted: '#5A6E74', // Texto atenuado (>= 5.2:1 sobre #FFFFFF y >= 4.7:1 sobre #F7F4EC)

    // Petróleo — acción principal
    brand: {
      main: '#125A65', // 7.7:1 con #FFFFFF
      dark: '#0E4750', // 10.3:1 con #FFFFFF
      light: '#E9F2F3',
      border: '#B8D4D8',
      contrastText: '#FFFFFF',
    },

    // Cobre — pestaña y acentos de marca (nunca usado para semáforos de estado)
    accent: {
      main: '#AE4C29', // 5.4:1 sobre #FFFFFF
      onInk: '#F59C70', // Cobre sobre fondo Tinta #102F38
      light: '#FBF1EC',
      border: '#E9C5B5',
    },

    // Verde — Completa / Vigente / Habilitado
    emerald: {
      main: '#047857', // 5.48:1 con #FFFFFF
      dark: '#065F46', // 7.60:1 sobre #ECFDF5
      light: '#ECFDF5',
      border: '#A7F3D0',
      contrastText: '#FFFFFF',
    },

    // Ámbar — Pendiente / Por vencer
    amber: {
      main: '#92400E', // 7.1:1 con #FFFFFF
      dark: '#78350F', // 8.6:1 sobre #FFFBEB
      light: '#FFFBEB',
      border: '#FDE68A',
      contrastText: '#FFFFFF',
    },

    // Carmesí — Vencido / Faltante / Acción vencida
    coral: {
      main: '#9F1239', // 8.4:1 con #FFFFFF
      dark: '#881337', // 9.5:1 sobre #FFF1F2
      light: '#FFF1F2',
      border: '#FECDD3',
      contrastText: '#FFFFFF',
    },

    // Petróleo informativo — Portal solo lectura / En progreso
    info: {
      main: '#125A65',
      dark: '#102F38',
      light: '#E9F2F3',
      border: '#B8D4D8',
      contrastText: '#FFFFFF',
    },
  },

  fonts: {
    display: '"Source Serif 4", Georgia, serif',
    sans: '"IBM Plex Sans", -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif',
    mono: '"IBM Plex Mono", ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace',
  },

  radii: {
    sm: 6,
    md: 6,
    lg: 6,
  },

  shadows: {
    none: 'none',
    card: 'none',
    elevated: '0 8px 24px rgb(16 47 56 / 12%)',
  },

  motion: {
    fast: '150ms cubic-bezier(0.16, 1, 0.3, 1)',
    normal: '200ms cubic-bezier(0.16, 1, 0.3, 1)',
  },
} as const;

/** Reusable sx for Source Serif 4 display / cover titles (weight 600). */
export const displaySx: SxProps<Theme> = {
  fontFamily: tokens.fonts.display,
  fontWeight: 600,
  letterSpacing: '-0.015em',
};

/** Reusable sx for monospace identifiers (RUT, Código SENCE, códigos SGC, diplomas, fechas). */
export const monoSx: SxProps<Theme> = {
  fontFamily: tokens.fonts.mono,
  fontVariantNumeric: 'tabular-nums',
  letterSpacing: '-0.01em',
};

/** Reusable sx for tabular numeric KPIs, scores, UF/CLP prices, and dates. */
export const tabularSx: SxProps<Theme> = {
  fontVariantNumeric: 'tabular-nums',
};
