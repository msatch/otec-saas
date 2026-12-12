import { useState } from 'react';
import {
  AppBar,
  Box,
  Divider,
  Drawer,
  IconButton,
  List,
  ListItemButton,
  ListItemIcon,
  ListItemText,
  MenuItem,
  Select,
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
import { NavLink, Outlet } from 'react-router-dom';
import type { ReactElement } from 'react';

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
  { label: 'Onboarding', to: '/onboarding', icon: <SettingsIcon /> },
];

export function AppShell() {
  const [open, setOpen] = useState(false);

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
      {renderNavList(PRIMARY_NAV)}
      <Divider />
      {renderNavList(CONFIG_NAV)}
    </Box>
  );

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
          {/* TODO: real tenant switcher backed by memberships */}
          <Select size="small" value="demo" sx={{ color: 'inherit', minWidth: 160 }}>
            <MenuItem value="demo">OTEC Demo</MenuItem>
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
        <Outlet />
      </Box>
    </Box>
  );
}
