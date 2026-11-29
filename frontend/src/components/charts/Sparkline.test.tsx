import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { MetricCard } from '../MetricCard';
import { Sparkline } from './Sparkline';

describe('Sparkline', () => {
  it('names the measure and every value, oldest first', () => {
    render(<Sparkline values={[4, 8, 6]} label="Completed repetitions" />);
    expect(
      screen.getByRole('img', {
        name: 'Completed repetitions over the last 3 sessions: 4, 8, 6',
      }),
    ).toBeInTheDocument();
  });

  it('speaks a missing value as not recorded rather than zero', () => {
    render(<Sparkline values={[4, null, 6]} label="Completed repetitions" />);
    expect(
      screen.getByRole('img', {
        name: 'Completed repetitions over the last 3 sessions: 4, not recorded, 6',
      }),
    ).toBeInTheDocument();
  });

  it('shows only the most recent 8 sessions, rounded to one decimal', () => {
    render(
      <Sparkline values={[1, 2, 3, 4, 5, 6, 7, 8, 9, 87.3333]} label="Usable frames (percent)" />,
    );
    expect(
      screen.getByRole('img', {
        name: 'Usable frames (percent) over the last 8 sessions: 3, 4, 5, 6, 7, 8, 9, 87.3',
      }),
    ).toBeInTheDocument();
  });

  it('says which sessions carry quality flags', () => {
    render(
      <Sparkline values={[4, 2, 6]} flagged={[false, true, false]} label="Completed repetitions" />,
    );
    expect(
      screen.getByRole('img', {
        name: 'Completed repetitions over the last 3 sessions: 4, 2 (quality flagged), 6',
      }),
    ).toBeInTheDocument();
  });

  it('renders nothing with fewer than two recorded values', () => {
    const { container } = render(<Sparkline values={[5, null]} label="Completed repetitions" />);
    expect(container).toBeEmptyDOMElement();
  });
});

describe('MetricCard', () => {
  it('uses the sparkline label in the accessible name', () => {
    render(
      <MetricCard
        label="Latest usable frames"
        value={3}
        sparkline={[90, 72, 85]}
        sparklineLabel="Usable frames (percent)"
      />,
    );
    expect(
      screen.getByRole('img', {
        name: 'Usable frames (percent) over the last 3 sessions: 90, 72, 85',
      }),
    ).toBeInTheDocument();
  });

  it('shows no sparkline for a single session', () => {
    render(<MetricCard label="Recent sessions" value={1} sparkline={[4]} />);
    expect(screen.queryByRole('img')).not.toBeInTheDocument();
  });

  it('never renders a trend or direction chip', () => {
    const { container } = render(<MetricCard label="Latest completed repetitions" value={6} />);
    expect(container.querySelector('.trend-chip')).toBeNull();
  });
});
