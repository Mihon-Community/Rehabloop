import { render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/data', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/data')>()),
  loadSharedRecords: vi.fn(),
}));

import { loadSharedRecords } from '@/lib/data';
import { SharedRecordsPanel } from './SharedRecordsPanel';

function renderPanel() {
  render(
    <MemoryRouter>
      <SharedRecordsPanel />
    </MemoryRouter>,
  );
}

describe('SharedRecordsPanel', () => {
  it('lists shared records with neutral new/opened status and links', async () => {
    vi.mocked(loadSharedRecords).mockResolvedValue({
      source: 'live',
      data: [
        {
          session_id: '00000000-0000-0000-0000-0000000000a1',
          patient_id: 'p-1',
          patient_display_name: 'Synthetic Patient',
          session_started_at: '2026-11-28T21:37:00Z',
          session_status: 'completed',
          shared_at: '2026-11-29T09:00:00Z',
          viewed_at: null,
        },
        {
          session_id: '00000000-0000-0000-0000-0000000000a2',
          patient_id: 'p-1',
          patient_display_name: 'Synthetic Patient',
          session_started_at: '2026-11-27T12:47:00Z',
          session_status: 'completed',
          shared_at: '2026-11-28T09:00:00Z',
          viewed_at: '2026-11-28T10:00:00Z',
        },
      ],
    });
    renderPanel();

    const panel = await screen.findByRole('region', { name: 'Shared with you' });
    const rows = await within(panel).findAllByRole('row');
    expect(rows).toHaveLength(3); // header + 2
    expect(within(rows[1]).getByText('New')).toBeInTheDocument();
    expect(within(rows[2]).getByText('Opened')).toBeInTheDocument();
    expect(within(panel).getByText('1 new')).toBeInTheDocument();
    expect(within(rows[1]).getByRole('link', { name: /open record/i })).toHaveAttribute(
      'href',
      '/sessions/00000000-0000-0000-0000-0000000000a1/result',
    );
    expect(within(panel).queryByText('SIMULATED')).not.toBeInTheDocument();
  });

  it('explains the empty state in demo mode without inventing shares', async () => {
    vi.mocked(loadSharedRecords).mockResolvedValue({ data: [], source: 'simulated' });
    renderPanel();

    expect(await screen.findByText('No shared records yet')).toBeInTheDocument();
    expect(screen.getByText(/demo mode/i)).toBeInTheDocument();
  });
});
