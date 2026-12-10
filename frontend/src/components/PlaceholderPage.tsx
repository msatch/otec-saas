import { Card, CardContent, Chip, Stack, Typography } from '@mui/material';

interface Props {
  title: string;
  subtitle?: string;
  clause?: string;
}

export function PlaceholderPage({ title, subtitle, clause }: Props) {
  return (
    <Stack spacing={2}>
      <Stack direction="row" spacing={2} alignItems="center" flexWrap="wrap">
        <Typography variant="h4" component="h1">
          {title}
        </Typography>
        {clause && <Chip label={clause} size="small" variant="outlined" />}
      </Stack>
      {subtitle && <Typography color="text.secondary">{subtitle}</Typography>}
      <Card variant="outlined">
        <CardContent>
          <Typography>TODO: módulo pendiente de implementación.</Typography>
        </CardContent>
      </Card>
    </Stack>
  );
}
