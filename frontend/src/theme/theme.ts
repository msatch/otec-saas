import { createTheme } from '@mui/material/styles';
import { esES } from '@mui/material/locale';

// TODO: Replace with final color palette, typography, and UX design system
// Neutral structural theme only; no brand decisions made yet.
export const theme = createTheme(
  {
    palette: { mode: 'light' },
    shape: { borderRadius: 8 },
  },
  esES, // TODO: switch to es-CL specific strings if needed
);
