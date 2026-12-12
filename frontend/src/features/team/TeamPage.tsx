import { useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Alert,
  Avatar,
  Box,
  Button,
  Chip,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  IconButton,
  LinearProgress,
  MenuItem,
  Paper,
  Select,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  TextField,
  Tooltip,
  Typography,
} from '@mui/material';
import PersonAddOutlinedIcon from '@mui/icons-material/PersonAddOutlined';
import DeleteOutlineIcon from '@mui/icons-material/DeleteOutline';
import SwapHorizIcon from '@mui/icons-material/SwapHoriz';
import { ApiError } from '@/api/client';
import { api } from '@/api/endpoints';
import { useAuth } from '@/app/AuthContext';
import { useTenant } from '@/app/TenantContext';
import type { TeamMember } from '@/domain/nch2728';
import { PLAN_TIER_DISPLAY, ROLE_DISPLAY } from '@/domain/statusLabels';
import { PageHeader } from '@/components/ui/PageHeader';
import { SectionSkeleton } from '@/components/ui/LoadingSkeleton';
import { monoSx, tokens } from '@/theme/tokens';

type AssignableRole = 'quality_coordinator' | 'admin' | 'consultant';

function getErrorMessage(err: unknown): string {
  if (err instanceof ApiError) return err.message;
  if (err instanceof Error) return err.message;
  return 'No se pudo completar la operación.';
}

export function TeamPage() {
  const queryClient = useQueryClient();
  const { user } = useAuth();
  const { activeOrganization, activeOrganizationId, canManageBilling } = useTenant();

  const [inviteOpen, setInviteOpen] = useState(false);
  const [inviteEmail, setInviteEmail] = useState('');
  const [inviteRole, setInviteRole] = useState<AssignableRole>('quality_coordinator');
  const [transferTarget, setTransferTarget] = useState<TeamMember | null>(null);
  const [feedback, setFeedback] = useState<{ severity: 'success' | 'error'; text: string } | null>(
    null,
  );

  const teamQuery = useQuery({
    queryKey: ['team', activeOrganizationId],
    queryFn: () => api.listTeam(),
  });

  const invalidateTeam = () => {
    void queryClient.invalidateQueries({ queryKey: ['team'] });
    void queryClient.invalidateQueries({ queryKey: ['billing-subscription'] });
    void queryClient.invalidateQueries({ queryKey: ['auth', 'me'] });
  };

  const inviteMutation = useMutation({
    mutationFn: () => api.inviteTeamMember({ email: inviteEmail.trim(), role: inviteRole }),
    onSuccess: (member) => {
      setInviteOpen(false);
      setInviteEmail('');
      setInviteRole('quality_coordinator');
      setFeedback({
        severity: 'success',
        text: member.is_pending
          ? `Invitación registrada para ${member.email}. Se vinculará automáticamente cuando inicie sesión con Google.`
          : `${member.email} fue agregado inmediatamente al equipo del OTEC.`,
      });
      invalidateTeam();
    },
    onError: (err) => setFeedback({ severity: 'error', text: getErrorMessage(err) }),
  });

  const roleMutation = useMutation({
    mutationFn: ({ id, role }: { id: string; role: AssignableRole }) =>
      api.updateTeamMemberRole(id, { role }),
    onSuccess: () => {
      setFeedback({ severity: 'success', text: 'Rol actualizado correctamente.' });
      invalidateTeam();
    },
    onError: (err) => setFeedback({ severity: 'error', text: getErrorMessage(err) }),
  });

  const removeMutation = useMutation({
    mutationFn: (id: string) => api.removeTeamMember(id),
    onSuccess: () => {
      setFeedback({ severity: 'success', text: 'Miembro eliminado del OTEC.' });
      invalidateTeam();
    },
    onError: (err) => setFeedback({ severity: 'error', text: getErrorMessage(err) }),
  });

  const transferMutation = useMutation({
    mutationFn: (targetMembershipId: string) =>
      api.transferOwnership({ target_membership_id: targetMembershipId }),
    onSuccess: () => {
      setTransferTarget(null);
      setFeedback({
        severity: 'success',
        text: 'Propiedad transferida correctamente. Ahora tienes rol de Administrador.',
      });
      invalidateTeam();
    },
    onError: (err) => setFeedback({ severity: 'error', text: getErrorMessage(err) }),
  });

  const handleInviteSubmit = (e: FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    inviteMutation.mutate();
  };

  const overview = teamQuery.data;
  const seatPct =
    overview && overview.internal_seats_limit > 0
      ? Math.min(100, Math.round((overview.internal_seats_used / overview.internal_seats_limit) * 100))
      : 0;
  const isOwner = activeOrganization?.role === 'owner';

  return (
    <Stack spacing={3}>
      <PageHeader
        title="Equipo y Accesos"
        subtitle={
          activeOrganization
            ? `Administra quién accede a ${activeOrganization.brand_name || activeOrganization.legal_name} (RUT ${activeOrganization.rut}). Los consultores NCh 2728 son gratuitos y no consumen cupos internos.`
            : 'Administra los usuarios internos y consultores NCh 2728 de tu OTEC.'
        }
        actions={
          canManageBilling ? (
            <Button
              variant="contained"
              startIcon={<PersonAddOutlinedIcon fontSize="small" />}
              onClick={() => {
                setFeedback(null);
                setInviteOpen(true);
              }}
            >
              Invitar miembro
            </Button>
          ) : undefined
        }
      />

      {feedback && (
        <Alert severity={feedback.severity} onClose={() => setFeedback(null)}>
          {feedback.text}
        </Alert>
      )}

      {!canManageBilling && (
        <Alert severity="info" variant="outlined">
          Solo el <strong>Dueño</strong> o <strong>Administrador</strong> del OTEC puede invitar
          miembros o cambiar roles.
        </Alert>
      )}

      {teamQuery.isLoading ? (
        <SectionSkeleton lines={4} />
      ) : teamQuery.isError ? (
        <Alert severity="error">{getErrorMessage(teamQuery.error)}</Alert>
      ) : overview ? (
        <>
          <Paper variant="outlined" sx={{ p: 2.5 }}>
            <Stack spacing={1.25}>
              <Stack
                direction={{ xs: 'column', sm: 'row' }}
                justifyContent="space-between"
                alignItems={{ xs: 'flex-start', sm: 'center' }}
                spacing={1}
              >
                <Typography variant="subtitle2" fontWeight={700}>
                  Cupos internos ({PLAN_TIER_DISPLAY[overview.plan] ?? overview.plan})
                </Typography>
                <Stack direction="row" spacing={1} alignItems="center">
                  <Chip
                    size="small"
                    label={`${overview.internal_seats_used} / ${overview.internal_seats_limit} usuarios internos`}
                    color={
                      overview.internal_seats_used >= overview.internal_seats_limit
                        ? 'warning'
                        : 'default'
                    }
                    sx={monoSx}
                  />
                  <Chip
                    size="small"
                    color="info"
                    variant="outlined"
                    label={`${overview.consultant_count} consultor(es) · Ilimitados gratis`}
                  />
                </Stack>
              </Stack>
              <LinearProgress
                variant="determinate"
                value={seatPct}
                color={seatPct >= 100 ? 'warning' : 'primary'}
                sx={{ height: 6, borderRadius: 3 }}
              />
            </Stack>
          </Paper>

          <TableContainer component={Paper} variant="outlined">
            <Table size="small">
              <TableHead>
                <TableRow>
                  <TableCell>Usuario</TableCell>
                  <TableCell>Rol</TableCell>
                  <TableCell>Estado</TableCell>
                  {canManageBilling && <TableCell align="right">Acciones</TableCell>}
                </TableRow>
              </TableHead>
              <TableBody>
                {overview.members.map((member) => {
                  const roleMeta = ROLE_DISPLAY[member.role] ?? {
                    label: member.role,
                    color: 'default' as const,
                  };
                  const isSelf = member.user_id === user?.id;
                  const canEditRow = canManageBilling && member.role !== 'owner' && !isSelf;
                  const canTransferToRow = isOwner && member.role !== 'owner' && !member.is_pending;

                  return (
                    <TableRow key={member.id} hover>
                      <TableCell>
                        <Stack direction="row" spacing={1.25} alignItems="center">
                          <Avatar
                            src={member.avatar_url ?? undefined}
                            sx={{
                              width: 30,
                              height: 30,
                              fontSize: '0.8rem',
                              bgcolor: tokens.colors.ink,
                            }}
                          >
                            {(member.full_name || member.email)[0].toUpperCase()}
                          </Avatar>
                          <Box>
                            <Typography variant="body2" fontWeight={600}>
                              {member.full_name || member.email}
                              {isSelf ? ' (Tú)' : ''}
                            </Typography>
                            <Typography variant="caption" color="text.secondary">
                              {member.email}
                            </Typography>
                          </Box>
                        </Stack>
                      </TableCell>
                      <TableCell>
                        {canEditRow ? (
                          <Select
                            size="small"
                            value={member.role}
                            disabled={roleMutation.isPending}
                            onChange={(e) =>
                              roleMutation.mutate({
                                id: member.id,
                                role: e.target.value as AssignableRole,
                              })
                            }
                            sx={{ minWidth: 190, fontSize: '0.8125rem' }}
                          >
                            <MenuItem value="quality_coordinator">Encargado de Calidad</MenuItem>
                            <MenuItem value="admin">Administrador</MenuItem>
                            <MenuItem value="consultant">Consultor NCh 2728 (Gratis)</MenuItem>
                          </Select>
                        ) : (
                          <Chip
                            size="small"
                            label={roleMeta.label}
                            color={roleMeta.color}
                            variant="outlined"
                          />
                        )}
                      </TableCell>
                      <TableCell>
                        {member.is_pending ? (
                          <Chip
                            size="small"
                            label="Pendiente de 1er ingreso"
                            color="warning"
                            variant="outlined"
                          />
                        ) : (
                          <Chip size="small" label="Activo" color="success" variant="outlined" />
                        )}
                      </TableCell>
                      {canManageBilling && (
                        <TableCell align="right">
                          <Stack direction="row" spacing={0.5} justifyContent="flex-end">
                            {canTransferToRow && (
                              <Tooltip title="Transferir propiedad de este OTEC">
                                <IconButton
                                  size="small"
                                  aria-label={`Transferir propiedad a ${member.email}`}
                                  onClick={() => setTransferTarget(member)}
                                >
                                  <SwapHorizIcon fontSize="small" />
                                </IconButton>
                              </Tooltip>
                            )}
                            {canEditRow && (
                              <Tooltip title="Quitar acceso">
                                <IconButton
                                  size="small"
                                  color="error"
                                  aria-label={`Quitar acceso a ${member.email}`}
                                  disabled={removeMutation.isPending}
                                  onClick={() => removeMutation.mutate(member.id)}
                                >
                                  <DeleteOutlineIcon fontSize="small" />
                                </IconButton>
                              </Tooltip>
                            )}
                          </Stack>
                        </TableCell>
                      )}
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </TableContainer>
        </>
      ) : null}

      {/* Invite Member Dialog */}
      <Dialog open={inviteOpen} onClose={() => setInviteOpen(false)} maxWidth="xs" fullWidth>
        <Box component="form" onSubmit={handleInviteSubmit}>
          <DialogTitle>Invitar miembro al OTEC</DialogTitle>
          <DialogContent>
            <Stack spacing={2} pt={1}>
              <Typography variant="body2" color="text.secondary">
                Si la persona ya tiene cuenta en OTEC Al Día, accederá de inmediato. Si no, se
                vinculará automáticamente al ingresar con Google usando este correo.
              </Typography>
              <TextField
                label="Correo electrónico (Google)"
                type="email"
                placeholder="calidad@miotec.cl"
                value={inviteEmail}
                onChange={(e) => setInviteEmail(e.target.value)}
                required
                fullWidth
                autoFocus
              />
              <TextField
                select
                label="Rol en este OTEC"
                value={inviteRole}
                onChange={(e) => setInviteRole(e.target.value as AssignableRole)}
                fullWidth
              >
                <MenuItem value="quality_coordinator">
                  Encargado de Calidad (opera cursos, SGC y CAPA)
                </MenuItem>
                <MenuItem value="admin">
                  Administrador (opera todo + gestiona equipo y plan)
                </MenuItem>
                <MenuItem value="consultant">
                  Consultor NCh 2728 (solo lectura + panel consultor · Gratis)
                </MenuItem>
              </TextField>
            </Stack>
          </DialogContent>
          <DialogActions sx={{ px: 3, pb: 2 }}>
            <Button onClick={() => setInviteOpen(false)}>Cancelar</Button>
            <Button
              type="submit"
              variant="contained"
              disabled={inviteMutation.isPending || !inviteEmail.trim()}
            >
              {inviteMutation.isPending ? 'Invitando…' : 'Enviar invitación'}
            </Button>
          </DialogActions>
        </Box>
      </Dialog>

      {/* Transfer Ownership Dialog */}
      <Dialog
        open={Boolean(transferTarget)}
        onClose={() => setTransferTarget(null)}
        maxWidth="xs"
        fullWidth
      >
        <DialogTitle>Transferir propiedad del OTEC</DialogTitle>
        <DialogContent>
          <Typography variant="body2" color="text.secondary">
            ¿Confirmas transferir el rol de <strong>Dueño</strong> de{' '}
            <strong>{activeOrganization?.brand_name || activeOrganization?.legal_name}</strong> a{' '}
            <strong>{transferTarget?.full_name || transferTarget?.email}</strong>? Pasarás
            automáticamente a rol <strong>Administrador</strong> y el nuevo dueño quedará a cargo de
            la propiedad y facturación del OTEC.
          </Typography>
        </DialogContent>
        <DialogActions sx={{ px: 3, pb: 2 }}>
          <Button onClick={() => setTransferTarget(null)}>Cancelar</Button>
          <Button
            variant="contained"
            color="warning"
            disabled={transferMutation.isPending}
            onClick={() => transferTarget && transferMutation.mutate(transferTarget.id)}
          >
            {transferMutation.isPending ? 'Transfiriendo…' : 'Confirmar transferencia'}
          </Button>
        </DialogActions>
      </Dialog>
    </Stack>
  );
}
