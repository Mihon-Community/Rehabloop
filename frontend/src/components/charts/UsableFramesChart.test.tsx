import { render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { SessionRecord } from '@/types';
import { toSessionPoints } from './points';
import { UsableFramesChart, UsableFramesChartTable } from './UsableFramesChart';

const base = { protocol_id: 'p1', protocol_version: 1, status: 'completed' } as const;

const sessions: SessionRecord[] = [
  {
    ...base,
    id: 's2',
    started_at: '2026-11-03T10:00:00Z',
    usable_frame_pct: 61.25,
    quality_flags: ['low_light', 'partial_frame'],
  },
  {
    ...base,
    id: 's1',
    started_at: '2026-11-01T10:00:00Z',
    usable_frame_pct: 89.5,
    quality_flags: [],
  },
  { ...base, id: 's3', started_at: '2026-11-05T10:00:00Z', quality_flags: [] },
];

describe('UsableFramesChartTable', () => {
  it('lists one row per session, oldest first, with gaps as "Not recorded"', () => {
    render(<UsableFramesChartTable points={toSessionPoints(sessions)} />);
    const table = screen.getByRole('table');
    expect(within(table).getByText(/Usable sampled frames per session/)).toBeInTheDocument();
    expect(
      within(table)
        .getAllByRole('columnheader')
        .map((h) => h.textContent),
    ).toEqual(['Session date', 'Usable sampled frames (%)', 'Quality flags']);

    const rows = within(table).getAllByRole('row').slice(1);
    expect(rows).toHaveLength(3);
    expect(Array.from(rows[0].querySelectorAll('th, td'), (c) => c.textContent)).toEqual([
      '2026-11-01',
      '89.5%',
      'None',
    ]);
    expect(Array.from(rows[1].querySelectorAll('th, td'), (c) => c.textContent)).toEqual([
      '2026-11-03',
      '61.3%',
      'low_light, partial_frame',
    ]);
    expect(Array.from(rows[2].querySelectorAll('th, td'), (c) => c.textContent)).toEqual([
      '2026-11-05',
      'Not recorded',
      'None',
    ]);
  });

  it('labels undated sessions by position without inventing a date', () => {
    const undated = sessions.map((s) => ({ ...s, started_at: undefined }));
    render(<UsableFramesChartTable points={toSessionPoints(undated)} />);
    const rows = screen.getAllByRole('row').slice(1);
    expect(within(rows[0]).getByRole('rowheader')).toHaveTextContent(
      'Session 1 (date not recorded)',
    );
  });

  it('uses no judgement wording', () => {
    const { container } = render(<UsableFramesChartTable points={toSessionPoints(sessions)} />);
    expect(container.textContent).not.toMatch(
      /better|worse|improv|declin|progress|recovery|good|bad/i,
    );
  });
});

describe('UsableFramesChart', () => {
  it('exposes an image role with a descriptive label', () => {
    render(<UsableFramesChart points={toSessionPoints(sessions)} reducedMotion />);
    const img = screen.getByRole('img');
    expect(img).toHaveAttribute('aria-label', expect.stringMatching(/usable sampled frames/i));
    expect(img.getAttribute('aria-label')).toMatch(/hollow markers/i);
    expect(img).toHaveStyle({ height: '220px' });
  });

  it('respects a custom height', () => {
    render(<UsableFramesChart points={[]} reducedMotion={false} height={160} />);
    expect(screen.getByRole('img')).toHaveStyle({ height: '160px' });
  });
});
