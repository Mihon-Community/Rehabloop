import { Line, LineChart, ResponsiveContainer, YAxis } from 'recharts';
import type { DotItemDotProps } from 'recharts';
import { oneDecimal } from './points';

/** How many of the most recent sessions a sparkline shows. */
const MAX_POINTS = 8;

/**
 * A tiny static line of the most recent recorded values (at most 8), oldest first.
 *
 * Deliberately not animated and without axes: it only shows the shape of the
 * last few sessions next to a headline number for the same measure. Missing
 * values stay as gaps (never zero), sessions with quality flags are drawn as a
 * hollow dot and said aloud as "quality flagged", and the latest recorded value
 * gets a small dot. Renders nothing when fewer than two values were recorded.
 */
export function Sparkline({
  values,
  label,
  flagged,
}: {
  values: (number | null)[];
  label: string;
  /** Parallel to `values`: true where that session carries quality flags. */
  flagged?: boolean[];
}) {
  const start = Math.max(0, values.length - MAX_POINTS);
  const data = values.slice(start).map((v, i) => ({
    i,
    v: typeof v === 'number' && Number.isFinite(v) ? oneDecimal(v) : null,
    flagged: flagged?.[start + i] ?? false,
  }));
  const recorded = data.filter((d) => d.v !== null).length;
  if (recorded < 2) return null;

  let lastIndex = -1;
  data.forEach((d, i) => {
    if (d.v !== null) lastIndex = i;
  });

  const spoken = data
    .map((d) =>
      d.v === null ? 'not recorded' : d.flagged ? `${d.v} (quality flagged)` : String(d.v),
    )
    .join(', ');
  const count = data.length;
  const ariaLabel = `${label} over the last ${count} session${count === 1 ? '' : 's'}: ${spoken}`;

  const renderDot = ({ index, cx, cy }: DotItemDotProps) => {
    const point = data[index];
    if (!point || point.v === null || typeof cx !== 'number' || typeof cy !== 'number') {
      return <g key={`dot-${index}`} />;
    }
    if (point.flagged) {
      return (
        <circle
          key={`dot-${index}`}
          cx={cx}
          cy={cy}
          r={2.5}
          fill="var(--card)"
          stroke="var(--chart-1)"
          strokeWidth={1.25}
        />
      );
    }
    return index === lastIndex ? (
      <circle key={`dot-${index}`} cx={cx} cy={cy} r={2.5} fill="var(--chart-1)" stroke="none" />
    ) : (
      <g key={`dot-${index}`} />
    );
  };

  return (
    <div className="sparkline" role="img" aria-label={ariaLabel}>
      <ResponsiveContainer width="100%" height="100%">
        <LineChart data={data} margin={{ top: 4, right: 4, bottom: 4, left: 4 }}>
          <YAxis hide domain={['dataMin', 'dataMax']} />
          <Line
            type="monotone"
            dataKey="v"
            stroke="var(--chart-1)"
            strokeWidth={1.75}
            dot={renderDot}
            activeDot={false}
            connectNulls={false}
            isAnimationActive={false}
          />
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}
