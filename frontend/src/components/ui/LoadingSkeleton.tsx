import { Box, Paper, Skeleton, Stack } from '@mui/material';

export function SectionSkeleton({ lines = 3 }: { lines?: number }) {
  return (
    <Paper variant="outlined" sx={{ p: 3 }}>
      <Stack spacing={1.5}>
        <Skeleton variant="text" width="38%" height={26} />
        <Skeleton variant="text" width="64%" height={18} />
        <Skeleton variant="rounded" height={10} sx={{ my: 0.5 }} />
        {Array.from({ length: lines }).map((_, idx) => (
          <Skeleton key={idx} variant="rounded" height={34} />
        ))}
      </Stack>
    </Paper>
  );
}

export function TableSkeleton({ rows = 4 }: { rows?: number }) {
  return (
    <Paper variant="outlined" sx={{ p: 2 }}>
      <Stack spacing={1.25}>
        <Box sx={{ display: 'grid', gridTemplateColumns: '2fr 1fr 1fr 1fr', gap: 2 }}>
          <Skeleton variant="text" height={20} />
          <Skeleton variant="text" height={20} />
          <Skeleton variant="text" height={20} />
          <Skeleton variant="text" height={20} />
        </Box>
        {Array.from({ length: rows }).map((_, idx) => (
          <Skeleton key={idx} variant="rounded" height={38} />
        ))}
      </Stack>
    </Paper>
  );
}
