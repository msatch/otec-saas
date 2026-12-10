import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { Providers } from './providers';
import { AppRoutes } from './router';

describe('app smoke', () => {
  it('renders shell navigation and dashboard', () => {
    render(
      <Providers router={false}>
        <MemoryRouter initialEntries={['/']}>
          <AppRoutes />
        </MemoryRouter>
      </Providers>,
    );
    expect(screen.getAllByText('Modo Auditoría').length).toBeGreaterThan(0);
    expect(screen.getByRole('heading', { name: 'Inicio' })).toBeInTheDocument();
  });

  it('renders public route', () => {
    render(
      <Providers router={false}>
        <MemoryRouter initialEntries={['/encuesta/abc']}>
          <AppRoutes />
        </MemoryRouter>
      </Providers>,
    );
    expect(screen.getByText('Token: abc')).toBeInTheDocument();
  });
});
