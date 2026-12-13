import { paymentLabel } from '@/domain/paymentLabels';
import { useState, useEffect } from 'react';
import { Navigate } from 'react-router-dom';
import {
  Alert,
  Button,
  Container,
  Paper,
  Stack,
  Tab,
  Tabs,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableRow,
  TextField,
  Typography,
} from '@mui/material';
import {
  startAuthentication,
  startRegistration,
  type PublicKeyCredentialCreationOptionsJSON,
  type PublicKeyCredentialRequestOptionsJSON,
} from '@simplewebauthn/browser';
import { apiData } from '@/api/client';
import { useAuth } from './AuthContext';

const sections = {
  users: 'Usuarios',
  memberships: 'Membresías',
  organizations: 'OTECs',
  payments: 'Suscripciones y pagos',
  history: 'Actividad',
};
const labels: Record<string, string> = {
  paying: 'OTECs pagando',
  payers: 'RUTs facturados vigentes',
  billing_rut: 'RUT de facturación',
  initiated_by: 'Contratado por',
  created: 'Inicio de contratación',
  mrr: 'Ingreso mensual (UF)',
  trials: 'En prueba',
  users: 'Usuarios',
  collected: 'Cobros del mes (CLP)',
  issues: 'Pendientes de revisión',
  email: 'Correo',
  full_name: 'Nombre',
  last_login_at: 'Último ingreso',
  blocked: 'Suspensión',
  companies: 'OTECs y roles',
  legal_name: 'Razón social',
  rut: 'RUT',
  plan: 'Plan',
  status: 'Estado',
  current_period_end: 'Pagado hasta',
  trial_ends_at: 'Fin de prueba',
  billing_email: 'Facturación',
  members: 'Equipo',
  state: 'Suscripción',
  provider_id: 'ID Mercado Pago',
  next_charge: 'Próximo cobro',
  invoice: 'Cuota',
  payment: 'Pago',
  amount: 'Monto CLP',
  due: 'Vencimiento',
  paid: 'Fecha pago',
  role: 'Rol',
  invite_until: 'Invitación vence',
  tax: 'DTE pendiente',
  attempts: 'Reintentos',
  detail: 'Detalle de pago',
  refunded: 'Devolución CLP',
  folio: 'Folio DTE',
  past_due: 'En mora',
  cancelled: 'Contratos cancelados',
  at: 'Fecha',
  actor: 'Responsable',
  org: 'OTEC',
  action: 'Acción',
  details: 'Detalle',
};
type Report = { metrics: Record<string, number>; rows: Record<string, string | boolean | null>[] };
const call = <T,>(body: object) => apiData<T>('/platform/admin', { method: 'POST', body });
function display(value: string | boolean | null) {
  if (typeof value === 'boolean') return value ? 'Suspendido' : 'Sin suspensión';
  if (typeof value === 'string' && /^\d{4}-\d\d-\d\dT/.test(value))
    return new Date(value).toLocaleString('es-CL');
  return value ?? '—';
}
export function Platform() {
  const { isLoading, user } = useAuth();
  const [code, setCode] = useState('');
  const [report, setReport] = useState<Report>();
  const [section, setSection] = useState('users');
  const [q, setQ] = useState('');
  const [offset, setOffset] = useState(0);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!report) return;
    const timer = setTimeout(() => setReport(undefined), 300000);
    return () => clearTimeout(timer);
  }, [report]);
  if (isLoading) return null;
  if (!user) return <Navigate to="/ingresar?next=/admin" replace />;
  async function load(next = section, page = offset, change: object = {}) {
    setBusy(true);
    setError('');
    try {
      if (!report) {
        const { publicKey } = await call<{
          publicKey: PublicKeyCredentialCreationOptionsJSON | PublicKeyCredentialRequestOptionsJSON;
        }>({ action: 'challenge', code });
        setCode('');
        const credential =
          'user' in publicKey
            ? await startRegistration({ optionsJSON: publicKey })
            : await startAuthentication({ optionsJSON: publicKey });
        await call({ action: 'verify', credential });
      }
      const result = await call<Report>({ section: next, q, offset: page, ...change });
      setReport(result);
      setSection(next);
      setOffset(page);
    } catch {
      setReport(undefined);
      setError(
        'No se pudo completar la operación. Verifica tu acceso de plataforma y vuelve a autenticarte.',
      );
    } finally {
      setBusy(false);
    }
  }
  function change(action: string, id: unknown) {
    const reason = prompt('Indica el motivo de la acción. Quedará registrado en la bitácora.');
    if (reason && reason.trim().length >= 5) void load(section, offset, { action, id, reason });
  }
  const keys = Object.keys(report?.rows[0] ?? {}).filter((x) => x !== 'id');
  return (
    <Container maxWidth="xl">
      <Stack spacing={3} py={5}>
        <Typography variant="overline">OTEC Al Día · Acceso restringido</Typography>
        <Typography variant="h4">Administración de plataforma</Typography>
        {error && <Alert severity="error">{error}</Alert>}
        {!report ? (
          <Stack spacing={2} maxWidth={450}>
            <TextField
              type="password"
              label="Código de enrolamiento (solo primer ingreso)"
              value={code}
              onChange={(e) => setCode(e.target.value)}
            />
            <Button variant="contained" disabled={busy} onClick={() => void load()}>
              Verificar con llave de acceso
            </Button>
          </Stack>
        ) : (
          <>
            <Stack direction="row" gap={2} flexWrap="wrap">
              {Object.entries(report.metrics).map(([key, value]) => (
                <Paper variant="outlined" key={key} sx={{ p: 2, flex: 1 }}>
                  <Typography color="text.secondary">{labels[key]}</Typography>
                  <Typography variant="h5">{value.toLocaleString('es-CL')}</Typography>
                </Paper>
              ))}
            </Stack>
            <Tabs variant="scrollable" value={section} onChange={(_, key) => void load(key, 0)}>
              {Object.entries(sections).map(([key, label]) => (
                <Tab key={key} disabled={busy} value={key} label={label} />
              ))}
            </Tabs>
            <Stack direction="row" spacing={2}>
              <TextField
                size="small"
                label="Buscar"
                value={q}
                onChange={(e) => setQ(e.target.value)}
              />
              <Button disabled={busy} onClick={() => void load(section, 0)}>
                Actualizar
              </Button>
            </Stack>
            <Paper variant="outlined" sx={{ overflow: 'auto' }}>
              <Table size="small">
                <TableHead>
                  <TableRow>
                    {keys.map((k) => (
                      <TableCell key={k}>{labels[k]}</TableCell>
                    ))}
                    <TableCell />
                  </TableRow>
                </TableHead>
                <TableBody>
                  {report.rows.map((row, i) => (
                    <TableRow key={i}>
                      {keys.map((k) => (
                        <TableCell key={k}>
                          {['role', 'state', 'status'].includes(k) && row[k]
                            ? paymentLabel(String(row[k]))
                            : display(row[k])}
                        </TableCell>
                      ))}
                      <TableCell>
                        {section === 'memberships' &&
                          row.role !== 'owner' &&
                          Object.entries({
                            owner: 'Transferir propiedad',
                            admin: 'Administrador',
                            quality_coordinator: 'Encargado de Calidad',
                            consultant: 'Consultor',
                            remove: 'Quitar',
                          }).map(([action, label]) => (
                            <Button
                              key={action}
                              disabled={
                                busy ||
                                row.role === action ||
                                (action === 'owner' && !!row.invite_until)
                              }
                              onClick={() => change(action, row.id)}
                            >
                              {label}
                            </Button>
                          ))}
                        {section !== 'memberships' && row.id && (
                          <>
                            <Button
                              disabled={busy}
                              onClick={() => change(row.blocked ? 'restore' : 'block', row.id)}
                            >
                              {row.blocked ? 'Reactivar' : 'Suspender'}
                            </Button>
                            {section === 'users' ? (
                              <Button disabled={busy} onClick={() => change('revoke', row.id)}>
                                Cerrar sesiones
                              </Button>
                            ) : (
                              row.status === 'trialing' && (
                                <Button disabled={busy} onClick={() => change('extend', row.id)}>
                                  Extender 7 días
                                </Button>
                              )
                            )}
                          </>
                        )}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
              {!keys.length && <Typography p={3}>Sin resultados</Typography>}
            </Paper>
            <Stack direction="row">
              <Button disabled={busy || !offset} onClick={() => void load(section, offset - 50)}>
                Anterior
              </Button>
              <Button
                disabled={busy || report.rows.length < 50}
                onClick={() => void load(section, offset + 50)}
              >
                Siguiente
              </Button>
            </Stack>
          </>
        )}
        <Button href="/">Volver al inicio</Button>
      </Stack>
    </Container>
  );
}
