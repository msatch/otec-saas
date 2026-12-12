import { Box, Chip, Container, Stack, Typography } from '@mui/material';
import VerifiedUserOutlinedIcon from '@mui/icons-material/VerifiedUserOutlined';
import { Link as RouterLink, Outlet } from 'react-router-dom';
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
              <Box
                sx={{
                  width: 28,
                  height: 28,
                  borderRadius: '7px',
                  bgcolor: tokens.colors.ink,
                  color: '#34D399',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
              >
                <VerifiedUserOutlinedIcon sx={{ fontSize: 17 }} />
              </Box>
              <Typography variant="subtitle1" sx={{ fontWeight: 700 }}>
                OTEC Al Día
              </Typography>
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
            OTEC Al Día · Gestión Operacional y Evidencia NCh 2728:2015 con trazabilidad
            cronológica.
          </Typography>
        </Container>
      </Box>
    </Box>
  );
}
