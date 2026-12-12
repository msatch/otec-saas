import { useState, type ReactElement } from 'react';
import {
  AppBar,
  Box,
  Chip,
  Divider,
  Drawer,
  IconButton,
  List,
  ListItemButton,
  ListItemIcon,
  ListItemText,
  MenuItem,
  Select,
  Stack,
  Toolbar,
  Typography,
} from '@mui/material';
import MenuIcon from '@mui/icons-material/Menu';
import HomeIcon from '@mui/icons-material/Home';
import SchoolIcon from '@mui/icons-material/School';
import PersonIcon from '@mui/icons-material/Person';
import BusinessIcon from '@mui/icons-material/Business';
import PollIcon from '@mui/icons-material/Poll';
import BarChartIcon from '@mui/icons-material/BarChart';
import DescriptionIcon from '@mui/icons-material/Description';
import TrendingUpIcon from '@mui/icons-material/TrendingUp';
import FactCheckIcon from '@mui/icons-material/FactCheck';
import SettingsIcon from '@mui/icons-material/Settings';
import CreditCardIcon from '@mui/icons-material/CreditCard';
import DomainIcon from '@mui/icons-material/Domain';
import { NavLink, Outlet } from 'react-router-dom';
import { TenantProvider, useTenant } from '@/app/TenantContext';
import { PlanGatingBanner } from '@/features/billing/PlanGatingBanner';

const DRAWER_WIDTH = 248;

interface NavItem {
  label: string;
  to: string;
  icon: ReactElement;
  end?: boolean;
}

const PRIMARY_NAV: NavItem[] = [
  { label: 'Inicio', to: '/', icon: <HomeIcon />, end: true },
  { label: 'Cursos', to: '/cursos', icon: <SchoolIcon /> },
  { label: 'Relatores', to: '/relatores', icon: <PersonIcon /> },
  { label: 'Proveedores', to: '/proveedores', icon: <BusinessIcon /> },
  { label: 'Encuestas', to: '/encuestas', icon: <PollIcon /> },
  { label: 'Indicadores', to: '/indicadores', icon: <BarChartIcon /> },
  { label: 'SGC / Lista Maestra', to: '/sgc', icon: <DescriptionIcon /> },
  { label: 'Mejora', to: '/mejora', icon: <TrendingUpIcon /> },
  { label: 'Modo Auditoría', to: '/auditoria', icon: <FactCheckIcon /> },
];

const CONFIG_NAV: NavItem[] = [
  { label: 'Suscripción', to: '/suscripcion', icon: <CreditCardIcon /> },
  { label: 'Onboarding', to: '/onboarding', icon: <SettingsIcon /> },
];

function AppShellInner() {
  const [open, setOpen] = useState(false);
  const {
    organizations,
    activeOrganizationId,
    isLoadingOrganizations,
    hasConsultantAccess,
    switchOrganization,
  } = useTenant();

  const renderNavList = (items: NavItem[]) => (
    <List>
      {items.map((item) => (
        <ListItemButton
          key={item.to}
          component={NavLink}
          to={item.to}
          end={item.end}
          onClick={() => setOpen(false)}
          sx={{
            '&.active': {
              bgcolor: 'action.selected',
              fontWeight: 600,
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
    <Box>
      <Toolbar>
        <Typography variant="h6">OTEC Al Día</Typography>
      </Toolbar>
      {hasConsultantAccess && (
        <>
          {renderNavList([
            { label: 'Panel Consultor', to: '/consultor', icon: <DomainIcon /> },
          ])}
          <Divider />
        </>
      )}
      {renderNavList(PRIMARY_NAV)}
      <Divider />
      {renderNavList(CONFIG_NAV)}
    </Box>
  );

  const selectValue =
    organizations.length > 0
      ? organizations.some((o) => o.id === activeOrganizationId)
        ? (activeOrganizationId ?? organizations[0].id)
        : organizations[0].id
      : 'demo';

  return (
    <Box sx={{ display: 'flex' }}>
      <AppBar position="fixed" sx={{ zIndex: (t) => t.zIndex.drawer + 1 }}>
        <Toolbar>
          <IconButton
            color="inherit"
            edge="start"
            aria-label="Abrir menú"
            onClick={() => setOpen(true)}
            sx={{ mr: 2, display: { md: 'none' } }}
          >
            <MenuIcon />
          </IconButton>
          <Typography variant="h6" sx={{ flexGrow: 1 }}>
            NCh 2728
          </Typography>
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
              color: 'inherit',
              minWidth: 210,
              maxWidth: 320,
              '.MuiOutlinedInput-notchedOutline': { borderColor: 'rgba(255,255,255,0.4)' },
              '&:hover .MuiOutlinedInput-notchedOutline': { borderColor: 'rgba(255,255,255,0.75)' },
              '.MuiSvgIcon-root': { color: 'inherit' },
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
                      <Typography variant="caption" color="text.secondary" noWrap display="block">
                        {org.rut}
                      </Typography>
                    </Box>
                    {org.role === 'consultant' && (
                      <Chip size="small" label="Consultor" color="info" variant="outlined" />
                    )}
                  </Stack>
                </MenuItem>
              ))
            )}
          </Select>
        </Toolbar>
      </AppBar>
      <Drawer
        variant="temporary"
        open={open}
        onClose={() => setOpen(false)}
        ModalProps={{ keepMounted: true }}
        sx={{ display: { xs: 'block', md: 'none' }, '& .MuiDrawer-paper': { width: DRAWER_WIDTH } }}
      >
        {drawer}
      </Drawer>
      <Drawer
        variant="permanent"
        open
        sx={{
          display: { xs: 'none', md: 'block' },
          width: DRAWER_WIDTH,
          flexShrink: 0,
          '& .MuiDrawer-paper': { width: DRAWER_WIDTH, boxSizing: 'border-box' },
        }}
      >
        {drawer}
      </Drawer>
      <Box component="main" sx={{ flexGrow: 1, p: 3, minWidth: 0 }}>
        <Toolbar />
        <PlanGatingBanner />
        <Outlet />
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
