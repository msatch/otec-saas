import { useState, type MouseEvent, type ReactElement } from 'react';
import {
  AppBar,
  Avatar,
  Box,
  Chip,
  Divider,
  Drawer,
  IconButton,
  List,
  ListItemButton,
  ListItemIcon,
  ListItemText,
  Menu,
  MenuItem,
  Select,
  Stack,
  Toolbar,
  Tooltip,
  Typography,
} from '@mui/material';
import MenuIcon from '@mui/icons-material/Menu';
import HomeOutlinedIcon from '@mui/icons-material/HomeOutlined';
import SchoolOutlinedIcon from '@mui/icons-material/SchoolOutlined';
import PersonOutlineIcon from '@mui/icons-material/PersonOutline';
import BusinessOutlinedIcon from '@mui/icons-material/BusinessOutlined';
import PollOutlinedIcon from '@mui/icons-material/PollOutlined';
import InsightsOutlinedIcon from '@mui/icons-material/InsightsOutlined';
import DescriptionOutlinedIcon from '@mui/icons-material/DescriptionOutlined';
import TrendingUpIcon from '@mui/icons-material/TrendingUp';
import FactCheckOutlinedIcon from '@mui/icons-material/FactCheckOutlined';
import TuneOutlinedIcon from '@mui/icons-material/TuneOutlined';
import CreditCardOutlinedIcon from '@mui/icons-material/CreditCardOutlined';
import DomainOutlinedIcon from '@mui/icons-material/DomainOutlined';
import VerifiedUserOutlinedIcon from '@mui/icons-material/VerifiedUserOutlined';
import AddBusinessOutlinedIcon from '@mui/icons-material/AddBusinessOutlined';
import AccountCircleOutlinedIcon from '@mui/icons-material/AccountCircleOutlined';
import GroupOutlinedIcon from '@mui/icons-material/GroupOutlined';
import LogoutIcon from '@mui/icons-material/Logout';
import { NavLink, Outlet, useNavigate } from 'react-router-dom';
import { useAuth } from '@/app/AuthContext';
import { TenantProvider, useTenant } from '@/app/TenantContext';
import { PlanGatingBanner } from '@/features/billing/PlanGatingBanner';
import { monoSx, tokens } from '@/theme/tokens';

const DRAWER_WIDTH = 252;
const TOPBAR_HEIGHT = 56;

interface NavItem {
  label: string;
  to: string;
  icon: ReactElement;
  end?: boolean;
}

const OPERATIONS_NAV: NavItem[] = [
  { label: 'Inicio', to: '/', icon: <HomeOutlinedIcon fontSize="small" />, end: true },
  { label: 'Cursos', to: '/cursos', icon: <SchoolOutlinedIcon fontSize="small" /> },
  { label: 'Relatores', to: '/relatores', icon: <PersonOutlineIcon fontSize="small" /> },
  { label: 'Proveedores', to: '/proveedores', icon: <BusinessOutlinedIcon fontSize="small" /> },
  { label: 'Encuestas', to: '/encuestas', icon: <PollOutlinedIcon fontSize="small" /> },
];

const QUALITY_NAV: NavItem[] = [
  { label: 'Indicadores', to: '/indicadores', icon: <InsightsOutlinedIcon fontSize="small" /> },
  {
    label: 'SGC / Lista Maestra',
    to: '/sgc',
    icon: <DescriptionOutlinedIcon fontSize="small" />,
  },
  { label: 'Mejora', to: '/mejora', icon: <TrendingUpIcon fontSize="small" /> },
  { label: 'Modo Auditoría', to: '/auditoria', icon: <FactCheckOutlinedIcon fontSize="small" /> },
];

const CONFIG_NAV: NavItem[] = [
  { label: 'Equipo y Accesos', to: '/equipo', icon: <GroupOutlinedIcon fontSize="small" /> },
  { label: 'Suscripción', to: '/suscripcion', icon: <CreditCardOutlinedIcon fontSize="small" /> },
  { label: 'Onboarding', to: '/onboarding', icon: <TuneOutlinedIcon fontSize="small" /> },
];

function userInitial(name?: string | null, email?: string | null): string {
  const source = (name || email || 'U').trim();
  return (source[0] || 'U').toUpperCase();
}

function AppShellInner() {
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const [accountAnchor, setAccountAnchor] = useState<HTMLElement | null>(null);
  const { user, logout } = useAuth();
  const {
    organizations,
    activeOrganization,
    activeOrganizationId,
    isLoadingOrganizations,
    hasConsultantAccess,
    switchOrganization,
  } = useTenant();

  const handleOpenAccountMenu = (event: MouseEvent<HTMLElement>) => {
    setAccountAnchor(event.currentTarget);
  };

  const handleCloseAccountMenu = () => {
    setAccountAnchor(null);
  };

  const handleLogout = async () => {
    handleCloseAccountMenu();
    await logout();
    navigate('/ingresar', { replace: true });
  };

  const renderNavList = (items: NavItem[]) => (
    <List disablePadding sx={{ px: 1.25, py: 0.75 }}>
      {items.map((item) => (
        <ListItemButton
          key={item.to}
          component={NavLink}
          to={item.to}
          end={item.end}
          onClick={() => setOpen(false)}
          sx={{
            borderRadius: `${tokens.radii.sm}px`,
            minHeight: 36,
            px: 1.25,
            py: 0.65,
            mb: 0.25,
            color: tokens.colors.inkSecondary,
            border: '1px solid transparent',
            transition: `background-color ${tokens.motion.fast}, color ${tokens.motion.fast}, border-color ${tokens.motion.fast}`,
            '& .MuiListItemIcon-root': {
              minWidth: 32,
              color: tokens.colors.inkMuted,
            },
            '& .MuiListItemText-primary': {
              fontSize: '0.875rem',
              fontWeight: 500,
            },
            '&:hover': {
              bgcolor: 'rgba(15, 23, 42, 0.045)',
              color: tokens.colors.ink,
            },
            '&.active': {
              bgcolor: tokens.colors.surface,
              borderColor: tokens.colors.border,
              boxShadow: tokens.shadows.card,
              color: tokens.colors.ink,
              '& .MuiListItemIcon-root': {
                color: tokens.colors.brand.main,
              },
              '& .MuiListItemText-primary': {
                fontWeight: 600,
              },
            },
          }}
        >
          <ListItemIcon>{item.icon}</ListItemIcon>
          <ListItemText primary={item.label} />
        </ListItemButton>
      ))}
    </List>
  );

  const drawer = (
    <Stack sx={{ height: '100%', bgcolor: tokens.colors.surfaceSubtle }}>
      <Box
        sx={{
          height: TOPBAR_HEIGHT,
          px: 2,
          display: 'flex',
          alignItems: 'center',
          gap: 1.25,
          borderBottom: `1px solid ${tokens.colors.border}`,
        }}
      >
        <Box
          sx={{
            width: 28,
            height: 28,
            borderRadius: '7px',
            bgcolor: tokens.colors.ink,
            color: '#34D399',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            flexShrink: 0,
          }}
        >
          <VerifiedUserOutlinedIcon sx={{ fontSize: 17 }} />
        </Box>
        <Box sx={{ minWidth: 0 }}>
          <Typography variant="subtitle1" sx={{ fontWeight: 700, lineHeight: 1.2 }} noWrap>
            OTEC Al Día
          </Typography>
          <Typography
            variant="caption"
            color="text.secondary"
            sx={{ display: 'block', lineHeight: 1.2 }}
          >
            NCh 2728:2015
          </Typography>
        </Box>
      </Box>

      <Box sx={{ flexGrow: 1, overflowY: 'auto', py: 0.5 }}>
        {(organizations.length > 1 || hasConsultantAccess || organizations.length === 0) && (
          <>
            {renderNavList([
              {
                label: 'Mis OTECs',
                to: '/mis-otecs',
                icon: <DomainOutlinedIcon fontSize="small" />,
              },
              ...(hasConsultantAccess
                ? [
                    {
                      label: 'Panel Consultor',
                      to: '/consultor',
                      icon: <VerifiedUserOutlinedIcon fontSize="small" />,
                    },
                  ]
                : []),
            ])}
            <Divider sx={{ mx: 2, my: 0.5 }} />
          </>
        )}
        {renderNavList(OPERATIONS_NAV)}
        <Divider sx={{ mx: 2, my: 0.5 }} />
        {renderNavList(QUALITY_NAV)}
      </Box>

      <Box sx={{ borderTop: `1px solid ${tokens.colors.border}`, py: 0.5 }}>
        {renderNavList(CONFIG_NAV)}
      </Box>
    </Stack>
  );

  const selectValue =
    organizations.length > 0
      ? organizations.some((o) => o.id === activeOrganizationId)
        ? (activeOrganizationId ?? organizations[0].id)
        : organizations[0].id
      : 'demo';

  return (
    <Box sx={{ display: 'flex', minHeight: '100vh', bgcolor: 'background.default' }}>
      <Box
        component="a"
        href="#main-content"
        className="no-print"
        sx={{
          position: 'fixed',
          top: -64,
          left: 16,
          zIndex: (t) => t.zIndex.tooltip + 1,
          bgcolor: tokens.colors.ink,
          color: '#FFFFFF',
          px: 2,
          py: 1,
          borderRadius: `${tokens.radii.sm}px`,
          fontSize: '0.875rem',
          fontWeight: 600,
          textDecoration: 'none',
          '&:focus-visible': {
            top: 12,
          },
        }}
      >
        Saltar al contenido principal
      </Box>

      <AppBar
        position="fixed"
        color="inherit"
        elevation={0}
        className="no-print"
        sx={{
          width: { md: `calc(100% - ${DRAWER_WIDTH}px)` },
          ml: { md: `${DRAWER_WIDTH}px` },
          bgcolor: tokens.colors.surface,
          borderBottom: `1px solid ${tokens.colors.border}`,
        }}
      >
        <Toolbar
          sx={{
            minHeight: `${TOPBAR_HEIGHT}px !important`,
            px: { xs: 2, sm: 3 },
            gap: 1.5,
          }}
        >
          <IconButton
            color="inherit"
            edge="start"
            aria-label="Abrir menú"
            onClick={() => setOpen(true)}
            sx={{ mr: 0.5, display: { md: 'none' } }}
          >
            <MenuIcon />
          </IconButton>

          <Stack
            direction="row"
            spacing={1}
            alignItems="center"
            sx={{ flexGrow: 1, minWidth: 0 }}
          >
            <Typography
              variant="body2"
              color="text.secondary"
              sx={{ display: { xs: 'none', sm: 'inline' } }}
              noWrap
            >
              Sistema de Gestión de Calidad
            </Typography>
            {activeOrganization?.rut && (
              <Chip
                size="small"
                variant="outlined"
                label={`RUT ${activeOrganization.rut}`}
                sx={{ ...monoSx, display: { xs: 'none', lg: 'inline-flex' } }}
              />
            )}
          </Stack>

          <Select
            size="small"
            aria-label="Seleccionar OTEC activa"
            value={selectValue}
            disabled={isLoadingOrganizations && organizations.length === 0}
            onChange={(e) => {
              const nextOrgId = String(e.target.value);
              if (nextOrgId && nextOrgId !== 'demo') {
                switchOrganization(nextOrgId);
              }
            }}
            sx={{
              minWidth: { xs: 160, sm: 220 },
              maxWidth: 320,
              bgcolor: tokens.colors.canvas,
              fontSize: '0.875rem',
              fontWeight: 600,
              '& .MuiSelect-select': {
                py: 0.75,
              },
            }}
            renderValue={(value) => {
              const org = organizations.find((o) => o.id === value);
              if (!org) return 'OTEC Actual';
              return org.brand_name || org.legal_name;
            }}
          >
            {organizations.length === 0 ? (
              <MenuItem value="demo">OTEC Actual</MenuItem>
            ) : (
              organizations.map((org) => (
                <MenuItem key={org.id} value={org.id}>
                  <Stack
                    direction="row"
                    justifyContent="space-between"
                    alignItems="center"
                    spacing={1.5}
                    sx={{ width: '100%' }}
                  >
                    <Box sx={{ minWidth: 0 }}>
                      <Typography variant="body2" fontWeight={600} noWrap>
                        {org.brand_name || org.legal_name}
                      </Typography>
                      <Typography
                        variant="caption"
                        color="text.secondary"
                        noWrap
                        display="block"
                        sx={monoSx}
                      >
                        {org.rut}
                      </Typography>
                    </Box>
                    {org.role === 'consultant' && (
                      <Chip size="small" label="Consultor" color="info" />
                    )}
                  </Stack>
                </MenuItem>
              ))
            )}
          </Select>

          {user && (
            <>
              <Tooltip title={user.email}>
                <IconButton
                  color="inherit"
                  aria-label="Cuenta de usuario"
                  onClick={handleOpenAccountMenu}
                  size="small"
                  sx={{ p: 0.5 }}
                >
                  <Avatar
                    src={user.avatar_url ?? undefined}
                    alt={user.full_name ?? user.email}
                    imgProps={{ referrerPolicy: 'no-referrer' }}
                    sx={{
                      width: 30,
                      height: 30,
                      fontSize: '0.8125rem',
                      fontWeight: 600,
                      bgcolor: tokens.colors.ink,
                      color: '#FFFFFF',
                    }}
                  >
                    {userInitial(user.full_name, user.email)}
                  </Avatar>
                </IconButton>
              </Tooltip>
              <Menu
                anchorEl={accountAnchor}
                open={Boolean(accountAnchor)}
                onClose={handleCloseAccountMenu}
                transformOrigin={{ horizontal: 'right', vertical: 'top' }}
                anchorOrigin={{ horizontal: 'right', vertical: 'bottom' }}
                PaperProps={{
                  sx: {
                    mt: 0.75,
                    border: `1px solid ${tokens.colors.border}`,
                    boxShadow: tokens.shadows.elevated,
                    minWidth: 230,
                  },
                }}
              >
                <Box sx={{ px: 2, py: 1.25, maxWidth: 260 }}>
                  <Typography variant="subtitle2" noWrap>
                    {user.full_name || 'Usuario Google'}
                  </Typography>
                  <Typography variant="caption" color="text.secondary" noWrap display="block">
                    {user.email}
                  </Typography>
                </Box>
                <Divider />
                <MenuItem
                  onClick={() => {
                    handleCloseAccountMenu();
                    navigate('/perfil');
                  }}
                >
                  <ListItemIcon>
                    <AccountCircleOutlinedIcon fontSize="small" />
                  </ListItemIcon>
                  Mi perfil personal
                </MenuItem>
                <MenuItem
                  onClick={() => {
                    handleCloseAccountMenu();
                    navigate('/mis-otecs');
                  }}
                >
                  <ListItemIcon>
                    <DomainOutlinedIcon fontSize="small" />
                  </ListItemIcon>
                  Mis OTECs ({organizations.length})
                </MenuItem>
                <MenuItem
                  onClick={() => {
                    handleCloseAccountMenu();
                    navigate('/crear-otec');
                  }}
                >
                  <ListItemIcon>
                    <AddBusinessOutlinedIcon fontSize="small" />
                  </ListItemIcon>
                  Registrar nuevo OTEC
                </MenuItem>
                <MenuItem onClick={() => void handleLogout()}>
                  <ListItemIcon>
                    <LogoutIcon fontSize="small" />
                  </ListItemIcon>
                  Cerrar sesión
                </MenuItem>
              </Menu>
            </>
          )}
        </Toolbar>
      </AppBar>

      <Drawer
        variant="temporary"
        open={open}
        onClose={() => setOpen(false)}
        ModalProps={{ keepMounted: true }}
        className="no-print"
        sx={{
          display: { xs: 'block', md: 'none' },
          '& .MuiDrawer-paper': { width: DRAWER_WIDTH, boxSizing: 'border-box' },
        }}
      >
        {drawer}
      </Drawer>

      <Drawer
        variant="permanent"
        open
        className="no-print"
        sx={{
          display: { xs: 'none', md: 'block' },
          width: DRAWER_WIDTH,
          flexShrink: 0,
          '& .MuiDrawer-paper': {
            width: DRAWER_WIDTH,
            boxSizing: 'border-box',
            borderRight: `1px solid ${tokens.colors.border}`,
          },
        }}
      >
        {drawer}
      </Drawer>

      <Box
        component="main"
        id="main-content"
        tabIndex={-1}
        sx={{
          flexGrow: 1,
          minWidth: 0,
          pt: `${TOPBAR_HEIGHT}px`,
          outline: 'none',
        }}
      >
        <Box
          sx={{
            maxWidth: 1240,
            mx: 'auto',
            px: { xs: 2, sm: 3, md: 4 },
            py: { xs: 2.5, sm: 3.5 },
          }}
        >
          <PlanGatingBanner />
          <Outlet />
        </Box>
      </Box>
    </Box>
  );
}

export function AppShell() {
  return (
    <TenantProvider>
      <AppShellInner />
    </TenantProvider>
  );
}
