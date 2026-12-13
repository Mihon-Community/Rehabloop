import { render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { SessionRecord } from '@/types';
import { toSessionPoints } from './points';
import { AngleRangeChart, AngleRangeChartTable } from './AngleRangeChart';

const base = { protocol_id: 'p1', protocol_version: 1, status: 'completed' } as const;

const sessions: SessionRecord[] = [
  {
    ...base,
    id: 's2',
    started_at: '2026-11-03T10:00:00Z',
    projected_knee_angle_min_deg: 74.04,
    projected_knee_angle_max_deg: 112.36,
    quality_flags: ['CAMERA_SIDE_VIEW_ASSUMED', 'ANKLE_LANDMARK_LOW_CONFIDENCE'],
  },
  {
    ...base,
    id: 's1',
    started_at: '2026-11-01T10:00:00Z',
    projected_knee_angle_min_deg: 71.2,
    projected_knee_angle_max_deg: 118.4,
    quality_flags: [],
  },
  {
    ...base,
    id: 's3',
    started_at: '2026-11-05T10:00:00Z',
    projected_knee_angle_min_deg: 70,
    quality_flags: [],
  },
];

const cells = (row: HTMLElement) =>
  Array.from(row.querySelectorAll('th, td'), (c) => c.textContent);

describe('AngleRangeChartTable — non-knee joints', () => {
  it('labels the chart with the measured joint', () => {
    const elbow: SessionRecord[] = [
      {
        ...base,
        id: 'e1',
        started_at: '2026-11-01T10:00:00Z',
        projected_angle_min_deg: 95,
        projected_angle_max_deg: 115,
        exercise_type: 'elbow_flexion',
        measured_joint: 'elbow',
        quality_flags: [],
      },
    ];
    render(<AngleRangeChartTable points={toSessionPoints(elbow)} />);
    expect(screen.getByText(/Projected elbow angle range per session/)).toBeInTheDocument();
  });
});

describe('AngleRangeChartTable', () => {
  it('lists one row per session, oldest first, with gaps as "Not recorded"', () => {
    render(<AngleRangeChartTable points={toSessionPoints(sessions)} />);
    const table = screen.getByRole('table');
    expect(within(table).getByText(/Projected knee angle range per session/)).toBeInTheDocument();
    expect(
      within(table)
        .getAllByRole('columnheader')
        .map((h) => h.textContent),
    ).toEqual(['Session date', 'Lowest angle (deg)', 'Highest angle (deg)', 'Quality flags']);

    const rows = within(table).getAllByRole('row').slice(1);
    expect(rows).toHaveLength(3);
    expect(cells(rows[0])).toEqual(['2026-11-01', '71.2', '118.4', 'None']);
    expect(cells(rows[1])).toEqual([
      '2026-11-03',
      '74',
      '112.4',
      'CAMERA_SIDE_VIEW_ASSUMED, ANKLE_LANDMARK_LOW_CONFIDENCE',
    ]);
    expect(cells(rows[2])).toEqual(['2026-11-05', '70', 'Not recorded', 'None']);
  });

  it('states the configured target range in words when both ends are set', () => {
    render(
      <AngleRangeChartTable
        points={toSessionPoints(sessions)}
        target={{ angleMin: 60, angleMax: 120 }}
      />,
    );
    expect(screen.getByRole('table')).toHaveTextContent(
      'Configured target range: 60 to 120 degrees',
    );
  });

  it('omits the target when only one end is configured', () => {
    render(<AngleRangeChartTable points={toSessionPoints(sessions)} target={{ angleMin: 60 }} />);
    expect(screen.getByRole('table')).not.toHaveTextContent(/Configured target/);
  });

  it('labels undated sessions by position without inventing a date', () => {
    const undated = sessions.map((s) => ({ ...s, started_at: undefined }));
    render(<AngleRangeChartTable points={toSessionPoints(undated)} />);
    const rows = screen.getAllByRole('row').slice(1);
    expect(within(rows[0]).getByRole('rowheader')).toHaveTextContent(
      'Session 1 (date not recorded)',
    );
  });

  it('uses no judgement wording', () => {
    const { container } = render(
      <AngleRangeChartTable
        points={toSessionPoints(sessions)}
        target={{ angleMin: 60, angleMax: 120 }}
      />,
    );
    expect(container.textContent).not.toMatch(
      /better|worse|improv|declin|progress|recovery|good|bad/i,
    );
  });
});

describe('AngleRangeChart', () => {
  it('exposes an image role naming the plotted estimate, target and flagged sessions', () => {
    render(
      <AngleRangeChart
        points={toSessionPoints(sessions)}
        target={{ angleMin: 60, angleMax: 120 }}
        reducedMotion
      />,
    );
    const img = screen.getByRole('img');
    const label = img.getAttribute('aria-label') ?? '';
    expect(label).toMatch(/projected knee angle range \(estimate, degrees\)/i);
    expect(label).toMatch(/2 recorded sessions/);
    expect(label).toMatch(/configured target range, 60 to 120 degrees/i);
    expect(label).toMatch(/1 session with quality flags drawn as hollow/i);
    expect(img).toHaveStyle({ height: '220px' });
  });

  it('does not mention a target when none is configured, and respects a custom height', () => {
    render(<AngleRangeChart points={[]} reducedMotion={false} height={160} />);
    const img = screen.getByRole('img');
    expect(img.getAttribute('aria-label')).not.toMatch(/target/i);
    expect(img).toHaveStyle({ height: '160px' });
  });
});
