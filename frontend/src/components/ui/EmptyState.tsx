import type { ReactNode } from 'react';
import { Box, Stack, TableCell, TableRow, Typography } from '@mui/material';
import { tokens } from '@/theme/tokens';

export interface EmptyStateProps {
  icon?: ReactNode;
  title: string;
  description?: string;
  action?: ReactNode;
  compact?: boolean;
}

export function EmptyState({
  icon,
  title,
  description,
  action,
  compact = false,
}: EmptyStateProps) {
  return (
    <Stack
      spacing={1.25}
      alignItems="center"
      textAlign="center"
      sx={{ py: compact ? 3 : 4.5, px: 2 }}
    >
      {icon && (
        <Box
          sx={{
            width: 40,
            height: 40,
            borderRadius: `${tokens.radii.md}px`,
            bgcolor: tokens.colors.surfaceSubtle,
            border: `1px solid ${tokens.colors.border}`,
            color: tokens.colors.inkSecondary,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          {icon}
        </Box>
      )}
      <Box sx={{ maxWidth: '52ch' }}>
        <Typography variant="subtitle1" color="text.primary">
          {title}
        </Typography>
        {description && (
          <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>
            {description}
          </Typography>
        )}
      </Box>
      {action && <Box sx={{ pt: 0.5 }}>{action}</Box>}
    </Stack>
  );
}

export function TableEmptyRow({
  colSpan,
  icon,
  title,
  description,
  action,
}: EmptyStateProps & { colSpan: number }) {
  return (
    <TableRow>
      <TableCell colSpan={colSpan} sx={{ borderBottom: 0, p: 0 }}>
        <EmptyState
          icon={icon}
          title={title}
          description={description}
          action={action}
          compact
        />
      </TableCell>
    </TableRow>
  );
}
