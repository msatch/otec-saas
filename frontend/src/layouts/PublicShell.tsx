import { Box, Chip, Container, Stack, Typography } from '@mui/material';
import { Link as RouterLink, Outlet } from 'react-router-dom';
import { BrandLogo } from '@/components/BrandLogo';
import { tokens } from '@/theme/tokens';

export function PublicShell() {
  return (
    <Box
      sx={{
        minHeight: '100vh',
        bgcolor: 'background.default',
        display: 'flex',
        flexDirection: 'column',
      }}
    >
      <Box
        component="header"
        className="no-print"
        sx={{
          bgcolor: tokens.colors.surface,
          borderBottom: `1px solid ${tokens.colors.border}`,
        }}
      >
        <Container maxWidth="lg">
          <Stack
            direction="row"
            justifyContent="space-between"
            alignItems="center"
            sx={{ height: 56 }}
          >
            <Stack
              component={RouterLink}
              to="/"
              direction="row"
              spacing={1.25}
              alignItems="center"
              sx={{ textDecoration: 'none', color: 'text.primary' }}
            >
              <BrandLogo variant="full" height={24} />
            </Stack>

            <Chip
              size="small"
              variant="outlined"
              label="Portal Verificado NCh 2728:2015"
              sx={{ display: { xs: 'none', sm: 'inline-flex' } }}
            />
          </Stack>
        </Container>
      </Box>

      <Box component="main" id="main-content" sx={{ flexGrow: 1 }}>
        <Container maxWidth="lg" sx={{ py: { xs: 3, sm: 4.5 } }}>
          <Outlet />
        </Container>
      </Box>

      <Box
        component="footer"
        className="no-print"
        sx={{
          borderTop: `1px solid ${tokens.colors.border}`,
          bgcolor: tokens.colors.surface,
          py: 2,
        }}
      >
        <Container maxWidth="lg">
          <Typography variant="caption" color="text.secondary">
            Folio OTEC · Gestión de cursos y calidad para OTEC en Chile.
          </Typography>
        </Container>
      </Box>
    </Box>
  );
}
