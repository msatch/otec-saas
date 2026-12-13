import { createTheme } from '@mui/material/styles';
import { esES } from '@mui/material/locale';
import { tokens } from './tokens';

const { colors, fonts, radii, shadows, motion } = tokens;

export const theme = createTheme(
  {
    palette: {
      mode: 'light',
      primary: {
        main: colors.brand.main,
        dark: colors.brand.dark,
        light: colors.brand.light,
        contrastText: colors.brand.contrastText,
      },
      secondary: {
        main: colors.inkSecondary,
        dark: colors.ink,
        light: colors.surfaceSubtle,
        contrastText: '#FFFFFF',
      },
      success: {
        main: colors.emerald.main,
        dark: colors.emerald.dark,
        light: colors.emerald.light,
        contrastText: colors.emerald.contrastText,
      },
      warning: {
        main: colors.amber.main,
        dark: colors.amber.dark,
        light: colors.amber.light,
        contrastText: colors.amber.contrastText,
      },
      error: {
        main: colors.coral.main,
        dark: colors.coral.dark,
        light: colors.coral.light,
        contrastText: colors.coral.contrastText,
      },
      info: {
        main: colors.info.main,
        dark: colors.info.dark,
        light: colors.info.light,
        contrastText: colors.info.contrastText,
      },
      background: {
        default: colors.canvas,
        paper: colors.surface,
      },
      text: {
        primary: colors.ink,
        secondary: colors.inkSecondary,
        disabled: colors.inkMuted,
      },
      divider: colors.border,
      action: {
        hover: 'rgba(16, 47, 56, 0.04)',
        selected: colors.brand.light,
        focus: 'rgba(18, 90, 101, 0.14)',
        disabled: colors.inkMuted,
        disabledBackground: colors.surfaceSubtle,
      },
    },
    shape: {
      borderRadius: radii.md,
    },
    typography: {
      fontFamily: fonts.sans,
      h1: {
        fontFamily: fonts.display,
        fontSize: '2.125rem',
        fontWeight: 600,
        lineHeight: 1.18,
        letterSpacing: '-0.02em',
        textWrap: 'balance',
      },
      h2: {
        fontFamily: fonts.display,
        fontSize: '1.75rem',
        fontWeight: 600,
        lineHeight: 1.22,
        letterSpacing: '-0.018em',
        textWrap: 'balance',
      },
      h3: {
        fontSize: '1.625rem',
        fontWeight: 600,
        lineHeight: 1.22,
        letterSpacing: '-0.018em',
        fontVariantNumeric: 'tabular-nums',
      },
      h4: {
        fontSize: '1.5rem',
        fontWeight: 600,
        lineHeight: 1.26,
        letterSpacing: '-0.015em',
        textWrap: 'balance',
      },
      h5: {
        fontSize: '1.125rem',
        fontWeight: 600,
        lineHeight: 1.32,
        letterSpacing: '-0.012em',
        textWrap: 'balance',
      },
      h6: {
        fontSize: '1rem',
        fontWeight: 600,
        lineHeight: 1.38,
        letterSpacing: '-0.01em',
      },
      subtitle1: {
        fontSize: '0.9375rem',
        fontWeight: 600,
        lineHeight: 1.45,
      },
      subtitle2: {
        fontSize: '0.875rem',
        fontWeight: 600,
        lineHeight: 1.42,
      },
      body1: {
        fontSize: '1rem',
        lineHeight: 1.55,
      },
      body2: {
        fontSize: '0.875rem',
        lineHeight: 1.5,
      },
      caption: {
        fontSize: '0.75rem',
        lineHeight: 1.45,
      },
      overline: {
        fontFamily: fonts.mono,
        fontSize: '0.75rem',
        fontWeight: 500,
        lineHeight: 1.4,
        letterSpacing: '0.04em',
        textTransform: 'uppercase',
      },
      button: {
        fontSize: '0.875rem',
        fontWeight: 600,
        letterSpacing: '-0.005em',
        textTransform: 'none',
      },
    },
    components: {
      MuiCssBaseline: {
        styleOverrides: {
          body: {
            backgroundColor: colors.canvas,
            color: colors.ink,
          },
        },
      },
      MuiButtonBase: {
        defaultProps: {
          disableRipple: true,
        },
      },
      MuiButton: {
        defaultProps: {
          disableElevation: true,
        },
        styleOverrides: {
          root: {
            borderRadius: radii.sm,
            textTransform: 'none',
            fontWeight: 600,
            minHeight: 38,
            padding: '7px 15px',
            transition: `background-color ${motion.fast}, border-color ${motion.fast}, color ${motion.fast}, transform ${motion.fast}`,
            '&:active:not(:disabled)': {
              transform: 'translateY(0.5px)',
            },
          },
          sizeSmall: {
            minHeight: 32,
            padding: '4px 11px',
            fontSize: '0.8125rem',
          },
          sizeLarge: {
            minHeight: 44,
            padding: '10px 20px',
            fontSize: '0.9375rem',
          },
          outlined: {
            borderColor: colors.borderStrong,
            backgroundColor: colors.surface,
            '&:hover': {
              backgroundColor: colors.canvas,
              borderColor: colors.inkSecondary,
            },
          },
          outlinedPrimary: {
            borderColor: colors.brand.border,
            color: colors.brand.main,
            '&:hover': {
              backgroundColor: colors.brand.light,
              borderColor: colors.brand.main,
            },
          },
          outlinedError: {
            borderColor: colors.coral.border,
            color: colors.coral.main,
            '&:hover': {
              backgroundColor: colors.coral.light,
              borderColor: colors.coral.main,
            },
          },
          outlinedSuccess: {
            borderColor: colors.emerald.border,
            color: colors.emerald.main,
            '&:hover': {
              backgroundColor: colors.emerald.light,
              borderColor: colors.emerald.main,
            },
          },
          outlinedWarning: {
            borderColor: colors.amber.border,
            color: colors.amber.main,
            '&:hover': {
              backgroundColor: colors.amber.light,
              borderColor: colors.amber.main,
            },
          },
        },
      },
      MuiIconButton: {
        styleOverrides: {
          root: {
            borderRadius: radii.sm,
            transition: `background-color ${motion.fast}, color ${motion.fast}`,
          },
          sizeSmall: {
            width: 32,
            height: 32,
          },
        },
      },
      MuiPaper: {
        defaultProps: {
          elevation: 0,
        },
        styleOverrides: {
          root: {
            backgroundImage: 'none',
            borderRadius: radii.md,
          },
          outlined: {
            borderColor: colors.border,
            boxShadow: shadows.none,
          },
        },
      },
      MuiMenu: {
        styleOverrides: {
          paper: {
            borderRadius: radii.md,
            border: `1px solid ${colors.border}`,
            boxShadow: shadows.elevated,
          },
        },
      },
      MuiPopover: {
        styleOverrides: {
          paper: {
            borderRadius: radii.md,
            border: `1px solid ${colors.border}`,
            boxShadow: shadows.elevated,
          },
        },
      },
      MuiDialog: {
        styleOverrides: {
          paper: {
            borderRadius: radii.lg,
            border: `1px solid ${colors.border}`,
            boxShadow: shadows.elevated,
          },
        },
      },
      MuiDialogTitle: {
        styleOverrides: {
          root: {
            fontSize: '1.0625rem',
            fontWeight: 600,
            padding: '18px 24px',
            color: colors.ink,
          },
        },
      },
      MuiDialogContent: {
        styleOverrides: {
          root: {
            padding: '20px 24px',
          },
          dividers: {
            borderTopColor: colors.border,
            borderBottomColor: colors.border,
          },
        },
      },
      MuiDialogActions: {
        styleOverrides: {
          root: {
            padding: '14px 24px',
            gap: 4,
          },
        },
      },
      MuiDrawer: {
        styleOverrides: {
          paper: {
            backgroundImage: 'none',
            borderRadius: 0,
            borderColor: colors.border,
          },
          paperAnchorRight: {
            boxShadow: shadows.elevated,
          },
        },
      },
      MuiChip: {
        styleOverrides: {
          root: {
            borderRadius: radii.sm,
            fontWeight: 600,
            fontVariantNumeric: 'tabular-nums',
          },
          sizeSmall: {
            height: 24,
            fontSize: '0.75rem',
          },
          colorSuccess: {
            backgroundColor: colors.emerald.light,
            color: colors.emerald.main,
            border: `1px solid ${colors.emerald.border}`,
            '& .MuiChip-icon': { color: colors.emerald.main },
          },
          colorWarning: {
            backgroundColor: colors.amber.light,
            color: colors.amber.main,
            border: `1px solid ${colors.amber.border}`,
            '& .MuiChip-icon': { color: colors.amber.main },
          },
          colorError: {
            backgroundColor: colors.coral.light,
            color: colors.coral.main,
            border: `1px solid ${colors.coral.border}`,
            '& .MuiChip-icon': { color: colors.coral.main },
          },
          colorInfo: {
            backgroundColor: colors.info.light,
            color: colors.info.dark,
            border: `1px solid ${colors.info.border}`,
            '& .MuiChip-icon': { color: colors.info.main },
          },
          colorPrimary: {
            backgroundColor: colors.brand.light,
            color: colors.brand.dark,
            border: `1px solid ${colors.brand.border}`,
            '& .MuiChip-icon': { color: colors.brand.main },
          },
          outlined: {
            '&.MuiChip-colorDefault': {
              borderColor: colors.borderStrong,
              color: colors.inkSecondary,
              backgroundColor: colors.surface,
            },
          },
        },
      },
      MuiAlert: {
        styleOverrides: {
          root: {
            borderRadius: radii.md,
            border: '1px solid',
            alignItems: 'flex-start',
            fontSize: '0.875rem',
            lineHeight: 1.5,
          },
          standardSuccess: {
            backgroundColor: colors.emerald.light,
            borderColor: colors.emerald.border,
            color: colors.emerald.dark,
            '& .MuiAlert-icon': { color: colors.emerald.main },
          },
          standardWarning: {
            backgroundColor: colors.amber.light,
            borderColor: colors.amber.border,
            color: colors.amber.dark,
            '& .MuiAlert-icon': { color: colors.amber.main },
          },
          standardError: {
            backgroundColor: colors.coral.light,
            borderColor: colors.coral.border,
            color: colors.coral.dark,
            '& .MuiAlert-icon': { color: colors.coral.main },
          },
          standardInfo: {
            backgroundColor: colors.info.light,
            borderColor: colors.info.border,
            color: colors.info.dark,
            '& .MuiAlert-icon': { color: colors.info.main },
          },
        },
      },
      MuiTableHead: {
        styleOverrides: {
          root: {
            backgroundColor: colors.surfaceSubtle,
            '& .MuiTableCell-head': {
              color: colors.inkSecondary,
              fontWeight: 600,
              fontSize: '0.75rem',
              letterSpacing: '0.01em',
              borderBottom: `1px solid ${colors.border}`,
              paddingTop: 10,
              paddingBottom: 10,
              whiteSpace: 'nowrap',
            },
          },
        },
      },
      MuiTableCell: {
        styleOverrides: {
          root: {
            borderBottomColor: colors.border,
            paddingTop: 11,
            paddingBottom: 11,
            fontSize: '0.875rem',
          },
          sizeSmall: {
            paddingTop: 10,
            paddingBottom: 10,
            paddingLeft: 16,
            paddingRight: 16,
          },
        },
      },
      MuiTableRow: {
        styleOverrides: {
          root: {
            transition: `background-color ${motion.fast}`,
            '&.MuiTableRow-hover:hover': {
              backgroundColor: colors.surfaceHover,
            },
            '&:last-child td': {
              borderBottom: 0,
            },
          },
        },
      },
      MuiOutlinedInput: {
        styleOverrides: {
          root: {
            borderRadius: radii.sm,
            backgroundColor: colors.surface,
            transition: `border-color ${motion.fast}, box-shadow ${motion.fast}`,
            '& .MuiOutlinedInput-notchedOutline': {
              borderColor: colors.borderStrong,
            },
            '&:hover .MuiOutlinedInput-notchedOutline': {
              borderColor: colors.inkSecondary,
            },
            '&.Mui-focused .MuiOutlinedInput-notchedOutline': {
              borderColor: colors.brand.main,
              borderWidth: 2,
            },
          },
          input: {
            '&::placeholder': {
              color: colors.inkMuted,
              opacity: 1,
            },
          },
        },
      },
      MuiInputLabel: {
        styleOverrides: {
          root: {
            color: colors.inkSecondary,
            fontWeight: 500,
          },
        },
      },
      MuiFormHelperText: {
        styleOverrides: {
          root: {
            marginLeft: 2,
            fontSize: '0.75rem',
            color: colors.inkSecondary,
          },
        },
      },
      MuiTabs: {
        styleOverrides: {
          root: {
            minHeight: 42,
          },
          indicator: {
            height: 2,
            borderRadius: 0,
            backgroundColor: colors.brand.main,
          },
        },
      },
      MuiTab: {
        styleOverrides: {
          root: {
            textTransform: 'none',
            fontWeight: 600,
            fontSize: '0.875rem',
            minHeight: 42,
            padding: '10px 16px',
            color: colors.inkSecondary,
            '&.Mui-selected': {
              color: colors.brand.main,
            },
          },
        },
      },
      MuiLinearProgress: {
        styleOverrides: {
          root: {
            height: 7,
            borderRadius: 999,
            backgroundColor: colors.surfaceSubtle,
          },
          bar: {
            borderRadius: 999,
          },
        },
      },
      MuiToggleButton: {
        styleOverrides: {
          root: {
            textTransform: 'none',
            fontWeight: 600,
            borderColor: colors.borderStrong,
            color: colors.inkSecondary,
            '&.Mui-selected': {
              fontWeight: 600,
            },
          },
        },
      },
      MuiTooltip: {
        styleOverrides: {
          tooltip: {
            backgroundColor: colors.ink,
            color: colors.canvas,
            fontSize: '0.75rem',
            fontWeight: 500,
            padding: '6px 10px',
            borderRadius: radii.sm,
          },
        },
      },
    },
  },
  esES,
);
