import type { ReactNode } from 'react';
import { Box, Chip, Stack, Typography } from '@mui/material';

export interface PageHeaderProps {
  title: string;
  subtitle?: ReactNode;
  clauseTag?: string;
  actions?: ReactNode;
  leading?: ReactNode;
}

export function PageHeader({ title, subtitle, clauseTag, actions, leading }: PageHeaderProps) {
  return (
    <Stack
      direction={{ xs: 'column', sm: 'row' }}
      justifyContent="space-between"
      alignItems={{ xs: 'flex-start', sm: 'flex-start' }}
      spacing={2}
    >
      <Box sx={{ minWidth: 0 }}>
        {leading && <Box sx={{ mb: 0.75 }}>{leading}</Box>}
        <Stack direction="row" spacing={1.25} alignItems="center" flexWrap="wrap" useFlexGap>
          <Typography variant="h4" component="h1">
            {title}
          </Typography>
          {clauseTag && (
            <Chip
              size="small"
              variant="outlined"
              label={clauseTag}
              sx={{ fontWeight: 600 }}
            />
          )}
        </Stack>
        {subtitle && (
          <Typography
            variant="body2"
            color="text.secondary"
            sx={{ mt: 0.5, maxWidth: '68ch' }}
          >
            {subtitle}
          </Typography>
        )}
      </Box>

      {actions && (
        <Stack
          direction="row"
          spacing={1}
          alignItems="center"
          flexWrap="wrap"
          useFlexGap
          className="no-print"
          sx={{ flexShrink: 0 }}
        >
          {actions}
        </Stack>
      )}
    </Stack>
  );
}
