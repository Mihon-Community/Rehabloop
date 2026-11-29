import { useId } from 'react';
import {
  Area,
  CartesianGrid,
  ComposedChart,
  Line,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { shortDateLabel } from '@/lib/format';
import { oneDecimal, sessionRowLabel, type ChartTarget, type SessionPoint } from './points';

// Single series, so var(--chart-1) only. There is deliberately no threshold
// line: there is no universal "good enough" share of usable frames.

interface Props {
  points: SessionPoint[];
  /** Accepted for a uniform chart contract; no target applies to frame quality. */
  target?: ChartTarget;
  reducedMotion: boolean;
  syncId?: string;
  height?: number;
}

const ARIA_LABEL =
  'Line chart of usable sampled frames (percent) by session. Sessions with quality flags are drawn as hollow markers.';

const axisTick = { fill: 'var(--muted-foreground)', fontSize: 12 };
const axisLabel = { fill: 'var(--muted-foreground)', fontSize: 12 };

const formatPct = (value: number): string => `${oneDecimal(value)}%`;

function UsableFramesTooltip({
  active,
  payload,
}: {
  active?: boolean;
  payload?: ReadonlyArray<{ payload?: SessionPoint }>;
}) {
  const point = payload?.[0]?.payload;
  if (!active || !point) return null;
  return (
    <div className="chart-tooltip">
      <p className="chart-tooltip-label">
        {point.dated ? `Session on ${point.label}` : point.label}
      </p>
      <p className="chart-tooltip-row">
        <span
          className="chart-tooltip-dot"
          style={
            point.flagged
              ? { background: 'var(--card)', boxShadow: 'inset 0 0 0 1.5px var(--chart-1)' }
              : { background: 'var(--chart-1)' }
          }
          aria-hidden="true"
        />
        {point.usable === null
          ? 'Usable sampled frames: not recorded'
          : `Usable sampled frames: ${formatPct(point.usable)} (frames that passed the configured quality checks)`}
      </p>
      {point.flagged ? (
        <p className="chart-tooltip-row">Quality flags: {point.flags.join(', ')}</p>
      ) : null}
    </div>
  );
}

/** Usable sampled frames (%) per session. Plot only; the card is composed elsewhere. */
export function UsableFramesChart({ points, reducedMotion, syncId, height = 220 }: Props) {
  const gradientId = `usable-fill-${useId().replace(/:/g, '')}`;
  // Most recent recorded value: the only point that gets a direct label.
  const lastIndex = points.reduce((last, p, i) => (p.usable !== null ? i : last), -1);
  const motion = {
    isAnimationActive: !reducedMotion,
    animationDuration: 1400,
    animationEasing: 'ease-out' as const,
  };

  return (
    <div style={{ height }} className="w-full" role="img" aria-label={ARIA_LABEL}>
      <ResponsiveContainer width="100%" height="100%">
        <ComposedChart
          data={points}
          syncId={syncId}
          margin={{ top: 20, right: 20, bottom: 8, left: 0 }}
        >
          <defs>
            <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="var(--chart-1)" stopOpacity={0.22} />
              <stop offset="100%" stopColor="var(--chart-1)" stopOpacity={0} />
            </linearGradient>
          </defs>
          <CartesianGrid stroke="var(--border)" strokeWidth={1} vertical={false} />
          <XAxis
            dataKey="label"
            tick={axisTick}
            axisLine={false}
            tickLine={false}
            tickFormatter={shortDateLabel}
            interval="preserveStartEnd"
            minTickGap={16}
          />
          <YAxis
            width={58}
            domain={[0, 100]}
            ticks={[0, 25, 50, 75, 100]}
            tickFormatter={(v: number) => `${v}%`}
            tick={axisTick}
            axisLine={false}
            tickLine={false}
            label={{
              value: 'Usable frames (%)',
              angle: -90,
              position: 'insideLeft',
              style: { textAnchor: 'middle' },
              ...axisLabel,
            }}
          />
          <Tooltip
            cursor={{ stroke: 'var(--muted-foreground)', strokeWidth: 1 }}
            content={<UsableFramesTooltip />}
          />
          <Area
            type="monotone"
            dataKey="usable"
            stroke="none"
            fill={`url(#${gradientId})`}
            connectNulls={false}
            tooltipType="none"
            legendType="none"
            activeDot={false}
            {...motion}
          />
          <Line
            type="monotone"
            dataKey="usable"
            name="Usable sampled frames (%)"
            stroke="var(--chart-1)"
            strokeWidth={3.5}
            connectNulls={false}
            dot={(props) => {
              const { cx, cy, index, payload } = props as {
                cx?: number;
                cy?: number;
                index: number;
                payload?: SessionPoint;
              };
              if (cx == null || cy == null || !payload || payload.usable === null) {
                return <g key={`dot-${index}`} />;
              }
              return payload.flagged ? (
                <circle
                  key={`dot-${index}`}
                  cx={cx}
                  cy={cy}
                  r={5}
                  fill="var(--card)"
                  stroke="var(--chart-1)"
                  strokeWidth={2}
                />
              ) : (
                <circle
                  key={`dot-${index}`}
                  cx={cx}
                  cy={cy}
                  r={4}
                  fill="var(--chart-1)"
                  stroke="var(--card)"
                  strokeWidth={2}
                />
              );
            }}
            activeDot={{ r: 6, stroke: 'var(--card)', strokeWidth: 2 }}
            label={(props: unknown) => {
              const { x, y, value, index } = props as {
                x?: number;
                y?: number;
                value?: number | null;
                index?: number;
              };
              if (index !== lastIndex || value == null || x == null || y == null) {
                return <g />;
              }
              return (
                <text
                  x={x}
                  y={y - 12}
                  textAnchor="middle"
                  fontSize={13}
                  fontWeight={700}
                  fill="var(--foreground)"
                  style={{ fontVariantNumeric: 'tabular-nums' }}
                >
                  {formatPct(value)}
                </text>
              );
            }}
            {...motion}
          />
        </ComposedChart>
      </ResponsiveContainer>
    </div>
  );
}

/** Accessible table alternative: one row per session. */
export function UsableFramesChartTable({ points }: { points: SessionPoint[] }) {
  return (
    <table className="data-table">
      <caption>
        Usable sampled frames per session (percent of sampled frames that passed the configured
        quality checks), with any quality flags
      </caption>
      <thead>
        <tr>
          <th scope="col">Session date</th>
          <th scope="col">Usable sampled frames (%)</th>
          <th scope="col">Quality flags</th>
        </tr>
      </thead>
      <tbody>
        {points.map((p) => (
          <tr key={p.id}>
            <th scope="row">{sessionRowLabel(p)}</th>
            <td>{p.usable === null ? 'Not recorded' : formatPct(p.usable)}</td>
            <td>{p.flagged ? p.flags.join(', ') : 'None'}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
