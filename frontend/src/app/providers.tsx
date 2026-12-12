import { Component, type ErrorInfo, type ReactNode } from 'react';
import { Box, Button, CssBaseline, Paper, Stack, ThemeProvider, Typography } from '@mui/material';
import ErrorOutlineIcon from '@mui/icons-material/ErrorOutline';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { BrowserRouter } from 'react-router-dom';
import { theme } from '@/theme/theme';
import { tokens } from '@/theme/tokens';

const queryClient = new QueryClient({
  defaultOptions: { queries: { retry: 1, refetchOnWindowFocus: false } },
});

class ErrorBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null };
  static getDerivedStateFromError(error: Error) {
    return { error };
  }
  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error(error, info);
  }
  render() {
    if (this.state.error) {
      return (
        <ThemeProvider theme={theme}>
          <CssBaseline />
          <Box
            role="alert"
            sx={{
              minHeight: '100vh',
              bgcolor: tokens.colors.canvas,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              p: 3,
            }}
          >
            <Paper variant="outlined" sx={{ maxWidth: 440, width: '100%', p: 3.5 }}>
              <Stack spacing={2} alignItems="flex-start">
                <ErrorOutlineIcon color="error" />
                <Box>
                  <Typography variant="h6">Ocurrió un error inesperado</Typography>
                  <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>
                    No pudimos mostrar esta vista en este momento. Recarga la página para continuar
                    operando.
                  </Typography>
                </Box>
                <Button variant="contained" onClick={() => window.location.reload()}>
                  Recargar página
                </Button>
              </Stack>
            </Paper>
          </Box>
        </ThemeProvider>
      );
    }
    return this.props.children;
  }
}

export function Providers({
  children,
  router = true,
}: {
  children: ReactNode;
  router?: boolean;
}) {
  const content = router ? <BrowserRouter>{children}</BrowserRouter> : children;
  return (
    <ErrorBoundary>
      <QueryClientProvider client={queryClient}>
        <ThemeProvider theme={theme}>
          <CssBaseline />
          {content}
        </ThemeProvider>
      </QueryClientProvider>
    </ErrorBoundary>
  );
}
