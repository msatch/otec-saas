import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { parseParticipantsText } from './BulkParticipantsDialog';
import { CoursesPage } from './CoursesPage';

vi.mock('@/api/endpoints', () => ({
  api: {
    listCourseRuns: vi.fn().mockResolvedValue({
      data: [
        {
          id: 'run-1',
          course_id: 'c-1',
          course_name: 'Excel Avanzado SENCE',
          sence_code: '1237991001',
          modality: 'sincronico',
          starts_on: '2026-05-01',
          status: 'active',
          unlock_diploma_on_survey: true,
        },
      ],
      meta: { total: 1, limit: 100, offset: 0 },
    }),
    listCourses: vi.fn().mockResolvedValue({
      data: [
        {
          id: 'c-1',
          name: 'Excel Avanzado SENCE',
          sence_code: '1237991001',
          modality: 'sincronico',
          duration_hours: 16,
          active: true,
        },
      ],
      meta: { total: 1, limit: 100, offset: 0 },
    }),
    listRelators: vi.fn().mockResolvedValue({
      data: [],
      meta: { total: 0, limit: 100, offset: 0 },
    }),
  },
}));

describe('parseParticipantsText (Chilean RUT validation)', () => {
  it('validates, formats valid RUTs, rejects invalid check digits and duplicates', () => {
    const input = [
      'Nombre, RUT, Email, WhatsApp',
      'Juan Pérez, 12345678-5, juan@demo.cl, +56911112222',
      'María Error, 12345678-0, maria@demo.cl',
      'Juan Duplicado, 12.345.678-5, dup@demo.cl',
    ].join('\n');

    const rows = parseParticipantsText(input);
    expect(rows).toHaveLength(3);
    expect(rows[0].valid).toBe(true);
    expect(rows[0].rutFormatted).toBe('12.345.678-5');
    expect(rows[1].valid).toBe(false);
    expect(rows[1].error).toMatch(/RUT/i);
    expect(rows[2].valid).toBe(false);
    expect(rows[2].error).toMatch(/duplicado/i);
  });
});

describe('CoursesPage smoke test', () => {
  it('renders Ejecuciones tab with course run', async () => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter>
          <CoursesPage />
        </MemoryRouter>
      </QueryClientProvider>,
    );
    expect(screen.getByText('Cursos y Carpetas de Ejecución')).toBeInTheDocument();
    expect(await screen.findByText('Excel Avanzado SENCE')).toBeInTheDocument();
  });
});
