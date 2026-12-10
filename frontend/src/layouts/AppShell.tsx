import { useState } from 'react';
import {
  AppBar,
  Box,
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
import PollIcon from '@mui/icons-material/Poll';
import TrendingUpIcon from '@mui/icons-material/TrendingUp';
import FactCheckIcon from '@mui/icons-material/FactCheck';
import { NavLink, Outlet } from 'react-router-dom';
import type { ReactElement } from 'react';

const DRAWER_WIDTH = 240;

const NAV: Array<{ label: string; to: string; icon: ReactElement; end?: boolean }> = [
  { label: 'Inicio', to: '/', icon: <HomeIcon />, end: true },
  { label: 'Cursos', to: '/cursos', icon: <SchoolIcon /> },
  { label: 'Relatores', to: '/relatores', icon: <PersonIcon /> },
  { label: 'Encuestas', to: '/encuestas', icon: <PollIcon /> },
  { label: 'Mejora', to: '/mejora', icon: <TrendingUpIcon /> },
  { label: 'Modo Auditoría', to: '/modo-auditoria', icon: <FactCheckIcon /> },
];

export function AppShell() {
  const [open, setOpen] = useState(false);

  const drawer = (
    <Box>
      <Toolbar>
        <Typography variant="h6">OTEC Al Día</Typography>
      </Toolbar>
      <List>
        {NAV.map((item) => (
          <ListItemButton
            key={item.to}
            component={NavLink}
            to={item.to}
            end={item.end}
            onClick={() => setOpen(false)}
          >
            <ListItemIcon>{item.icon}</ListItemIcon>
            <ListItemText primary={item.label} />
          </ListItemButton>
        ))}
      </List>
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
