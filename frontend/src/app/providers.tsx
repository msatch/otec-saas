import { Component, type ErrorInfo, type ReactNode } from 'react';
import { CssBaseline, ThemeProvider } from '@mui/material';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { BrowserRouter } from 'react-router-dom';
import { theme } from '@/theme/theme';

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
      return <div role="alert">Ocurrió un error inesperado. Recarga la página.</div>;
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
