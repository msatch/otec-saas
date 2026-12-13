import { paymentLabel } from '@/domain/paymentLabels';
import { Alert, Button } from '@mui/material';
import { useQuery, useMutation } from '@tanstack/react-query';
import { apiData } from '@/api/client';
import { useAuth } from './AuthContext';
function pending(id?: string) {
  return apiData<Array<{ id: string; name: string; role: string; until: string }>>(
    '/auth/invitations',
    { method: 'POST', body: { id } },
  );
}
export function Invitations() {
  const { user } = useAuth();
  const list = useQuery({
    queryKey: ['invitations', user?.id],
    queryFn: () => pending(),
    enabled: !!user,
    retry: false,
  });
  const accept = useMutation({
    mutationFn: pending,
    onSuccess: () => window.location.assign('/mis-otecs'),
  });
  return (
    <>
      {accept.isError && <Alert severity="error">La invitación ya no está disponible.</Alert>}
      {list.data?.map((i) => (
        <Alert
          key={i.id}
          severity="info"
          action={
            <Button type="button" disabled={accept.isPending} onClick={() => accept.mutate(i.id)}>
              Aceptar
            </Button>
          }
        >
          {i.name} · {paymentLabel(i.role)} · Vence el{' '}
          {new Date(i.until).toLocaleDateString('es-CL')}
        </Alert>
      ))}
    </>
  );
}
