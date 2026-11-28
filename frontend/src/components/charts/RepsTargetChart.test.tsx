import { render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { RepsTargetChart, RepsTargetChartTable } from './RepsTargetChart';
import type { SessionPoint } from './points';

function point(overrides: Partial<SessionPoint>): SessionPoint {
  return {
    id: 'p',
    label: '2026-11-01',
    dated: true,
    status: 'completed',
    reps: 6,
    target: null,
    angleMin: null,
    angleMax: null,
    angleBand: null,
    usable: 90,
    flags: [],
    flagged: false,
    ...overrides,
  } as SessionPoint;
}

const points: SessionPoint[] = [
  point({ id: 'a', label: '2026-11-01', reps: 6 }),
  point({ id: 'b', label: '2026-11-03', reps: null }),
  point({
    id: 'c',
    label: '2026-11-05',
    reps: 4,
    flags: ['low_light', 'partial_frame'],
    flagged: true,
  }),
];

describe('RepsTargetChartTable', () => {
  it('lists one row per session with the configured target and flags', () => {
    render(<RepsTargetChartTable points={points} target={{ reps: 8 }} />);
    const table = screen.getByRole('table');
    expect(within(table).getByText(/configured target \(counts\)/i)).toBeInTheDocument();
    const headers = within(table)
      .getAllByRole('columnheader')
      .map((h) => h.textContent);
    expect(headers).toEqual([
      'Session date',
      'Completed repetitions',
      'Configured target',
      'Quality flags',
    ]);
    const rows = within(table).getAllByRole('row').slice(1);
    expect(rows).toHaveLength(3);
    expect(rows[0].textContent).toBe('2026-11-0168None');
    expect(within(rows[1]).getByText('Not recorded')).toBeInTheDocument();
    expect(within(rows[2]).getByText('low_light, partial_frame')).toBeInTheDocument();
  });

  it('prefers a per-session target and shows Not recorded when none applies', () => {
    render(
      <RepsTargetChartTable
        points={[point({ id: 'x', target: 10 }), point({ id: 'y', reps: 3 })]}
      />,
    );
    const rows = screen.getAllByRole('row').slice(1);
    expect(within(rows[0]).getByText('10')).toBeInTheDocument();
    expect(within(rows[1]).getByText('Not recorded')).toBeInTheDocument();
  });

  it('never renders a missing value as zero', () => {
    render(<RepsTargetChartTable points={[point({ id: 'z', reps: null })]} />);
    expect(screen.getAllByRole('cell')[0].textContent).toBe('Not recorded');
  });

  it('labels undated rows as a row header without inventing a date', () => {
    render(
      <RepsTargetChartTable points={[point({ id: 'u', label: 'Session 3', dated: false })]} />,
    );
    expect(screen.getByRole('rowheader')).toHaveTextContent('Session 3 (date not recorded)');
  });
});

describe('RepsTargetChart', () => {
  it('names the protocol target line in its aria-label', () => {
    render(<RepsTargetChart points={points} target={{ reps: 8 }} reducedMotion />);
    const img = screen.getByRole('img');
    expect(img).toHaveAttribute(
      'aria-label',
      expect.stringContaining('dashed line at the configured target of 8 repetitions'),
    );
    expect(img.getAttribute('aria-label')).toMatch(/Hollow bars mark sessions with quality flags/);
  });

  it('omits the hollow-bar sentence when no session is flagged', () => {
    render(<RepsTargetChart points={[point({ id: 'a' }), point({ id: 'b' })]} reducedMotion />);
    expect(screen.getByRole('img').getAttribute('aria-label')).not.toMatch(/Hollow/);
  });

  it('describes per-session targets when they differ from the protocol target', () => {
    render(
      <RepsTargetChart
        points={[point({ id: 'a', target: 8 }), point({ id: 'b', target: 10 })]}
        target={{ reps: 8 }}
        reducedMotion
      />,
    );
    const label = screen.getByRole('img').getAttribute('aria-label') ?? '';
    expect(label).toMatch(/dash marking each session’s configured target/);
    expect(label).not.toMatch(/dashed line/);
  });

  it('omits target wording when no target is configured', () => {
    render(<RepsTargetChart points={points} reducedMotion={false} height={180} />);
    const img = screen.getByRole('img');
    expect(img.getAttribute('aria-label')).not.toMatch(/target/);
    expect(img).toHaveStyle({ height: '180px' });
  });
});
