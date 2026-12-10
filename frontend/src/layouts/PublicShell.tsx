import { Box, Container, Typography } from '@mui/material';
import { Outlet } from 'react-router-dom';

export function PublicShell() {
  return (
    <Box sx={{ minHeight: '100vh', bgcolor: 'background.default' }}>
      <Container maxWidth="md" sx={{ py: 4 }}>
        <Typography variant="overline" color="text.secondary">
          OTEC Al Día
        </Typography>
        <Outlet />
      </Container>
    </Box>
  );
}
