import { useState } from 'react';
import { Box, Paper, Stack, Tab, Tabs } from '@mui/material';
import { PageHeader } from '@/components/ui/PageHeader';
import { CapaTab } from './CapaTab';
import { InternalAuditTab } from './InternalAuditTab';
import { ManagementReviewTab } from './ManagementReviewTab';

export function MejoraPage() {
  const [tab, setTab] = useState(0);

  return (
    <Stack spacing={3}>
      <PageHeader
        title="Mejora Continua"
        clauseTag="Cláusulas 9.2, 9.3 y 10"
        subtitle="Gestión de No Conformidades y CAPA, Auditoría Interna y Acta de Revisión por la Dirección."
      />

      <Paper variant="outlined" className="no-print">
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
