import { useState } from 'react';
import { Box, Paper, Stack, Tab, Tabs, Typography } from '@mui/material';
import { CapaTab } from './CapaTab';
import { InternalAuditTab } from './InternalAuditTab';
import { ManagementReviewTab } from './ManagementReviewTab';

export function MejoraPage() {
  const [tab, setTab] = useState(0);

  return (
    <Stack spacing={3}>
      <Box>
        <Typography variant="h4" fontWeight={600}>
          Mejora Continua
        </Typography>
        <Typography variant="body2" color="text.secondary">
          No Conformidades y CAPA, Auditoría Interna y Revisión por la Dirección (Cláusulas 9.2,
          9.3 y 10 NCh 2728:2015).
        </Typography>
      </Box>

      <Paper variant="outlined">
        <Tabs
          value={tab}
          onChange={(_, v: number) => setTab(v)}
          variant="scrollable"
          scrollButtons="auto"
        >
          <Tab label="No Conformidades y CAPA" />
          <Tab label="Auditoría Interna" />
          <Tab label="Revisión por la Dirección" />
        </Tabs>
      </Paper>

      <Box>
        {tab === 0 && <CapaTab />}
        {tab === 1 && <InternalAuditTab />}
        {tab === 2 && <ManagementReviewTab />}
      </Box>
    </Stack>
  );
}
