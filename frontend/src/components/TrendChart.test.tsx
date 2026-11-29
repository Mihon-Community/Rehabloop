import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { SessionRecord } from '@/types';
import { TrendChart } from './TrendChart';

const base = { protocol_id: 'p1', protocol_version: 1, status: 'completed' } as const;

const dated: SessionRecord[] = [
  { ...base, id: 'a', started_at: '2026-10-01T10:00:00Z', completed_reps: 5, quality_flags: [] },
  { ...base, id: 'b', started_at: '2026-11-20T10:00:00Z', completed_reps: 6, quality_flags: [] },
  {
    ...base,
    id: 'c',
    started_at: '2026-11-25T10:00:00Z',
    completed_reps: 7,
    usable_frame_pct: 72,
    quality_flags: ['low_light'],
  },
];

const undated: SessionRecord[] = dated.map(({ started_at: _drop, ...rest }) => {
  void _drop;
  return rest;
});

/** Radix tabs switch on mouse down, not click. */
const openTable = (title: RegExp) => {
  const card = screen.getByRole('region', { name: title });
  fireEvent.mouseDown(within(card).getByRole('tab', { name: /data table/i }), { button: 0 });
  return within(card).getByRole('table');
};

describe('TrendChart', () => {
  it('stacks three titled chart cards with a shared closing note', () => {
    render(<TrendChart sessions={dated} source="simulated" />);
    for (const title of [
      /Completed repetitions against target/,
      /Projected knee angle range per session/,
      /Usable sampled frames per session/,
    ]) {
      expect(screen.getByRole('region', { name: title })).toBeInTheDocument();
    }
    expect(screen.getAllByRole('tab', { name: /data table/i })).toHaveLength(3);
    expect(screen.getByText(/stored session values only/)).toBeInTheDocument();
    expect(screen.getByText(/no clinical conclusion/)).toBeInTheDocument();
  });

  it('describes a configured target in the caption only when one is drawn', () => {
    const { rerender } = render(<TrendChart sessions={dated} source="simulated" />);
    expect(screen.getAllByText(/No configured target is shown/)).toHaveLength(2);
    expect(screen.queryByText(/marks the configured target/)).not.toBeInTheDocument();
    rerender(
      <TrendChart
        sessions={dated}
        source="simulated"
        target={{ reps: 8, angleMin: 60, angleMax: 120 }}
      />,
    );
    expect(screen.queryByText(/No configured target is shown/)).not.toBeInTheDocument();
    expect(
      screen.getByText(/dashed neutral line or dash marks the configured target/),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/translucent neutral band marks the configured target range/),
    ).toBeInTheDocument();
  });

  it('one range control filters every chart at once', () => {
    render(<TrendChart sessions={dated} source="simulated" target={{ reps: 8 }} />);
    const group = screen.getByRole('group', { name: /date range for all charts/i });
    expect(screen.getByText(/3 sessions shown/)).toBeInTheDocument();

    fireEvent.click(within(group).getByRole('button', { name: '7d' }));
    expect(screen.getByText(/2 sessions shown/)).toBeInTheDocument();

    const reps = openTable(/Completed repetitions against target/);
    expect(within(reps).getAllByRole('row').slice(1)).toHaveLength(2);
    const usable = openTable(/Usable sampled frames per session/);
    const rows = within(usable).getAllByRole('row').slice(1);
    expect(rows).toHaveLength(2);
    expect(rows[1]).toHaveTextContent('low_light');
  });

  it('hides date filters when session dates are not recorded', () => {
    render(<TrendChart sessions={undated} source="simulated" />);
    expect(screen.queryByRole('button', { name: '7d' })).not.toBeInTheDocument();
    expect(screen.getByText(/Date filters need recorded session dates/)).toBeInTheDocument();
    expect(screen.getAllByText(/session order \(session dates were not recorded\)/).length).toBe(3);
  });

  it('labels the angle chart as an estimate and avoids judgement wording', () => {
    const { container } = render(
      <TrendChart sessions={dated} source="simulated" target={{ angleMin: 90, angleMax: 120 }} />,
    );
    expect(container).toHaveTextContent(/projected knee angle \(estimate, degrees/);
    expect(container.textContent ?? '').not.toMatch(
      /\b(better|worse|improv\w*|declin\w*|progress\w*|recovery)\b/i,
    );
  });
});
