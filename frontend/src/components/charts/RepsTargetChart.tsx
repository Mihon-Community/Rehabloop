import {
  Bar,
  CartesianGrid,
  ComposedChart,
  Rectangle,
  ReferenceLine,
  ResponsiveContainer,
  Scatter,
  Tooltip,
  XAxis,
  YAxis,
  type BarShapeProps,
  type ScatterShapeProps,
} from 'recharts';
import { shortDateLabel } from '@/lib/format';
import { sessionRowLabel, type ChartTarget, type SessionPoint } from './points';

interface RepsTargetChartProps {
  points: SessionPoint[];
  target?: ChartTarget;
  reducedMotion: boolean;
  syncId?: string;
  height?: number;
}

const axisTick = { fill: 'var(--muted-foreground)', fontSize: 12 };
const axisLabel = { fill: 'var(--muted-foreground)', fontSize: 12 };
const NEUTRAL = 'var(--muted-foreground)';
const MAX_BAR = 36;

/** Target that applies to one session: its own recorded target, else the protocol target. */
const targetFor = (point: SessionPoint, target?: ChartTarget): number | null =>
  point.target ?? (typeof target?.reps === 'number' ? target.reps : null);

/** True when any session carries a target that differs from the protocol target. */
const hasPerSessionTargets = (points: SessionPoint[], target?: ChartTarget): boolean =>
  points.some((p) => p.target !== null && p.target !== target?.reps);

function repsText(point: SessionPoint, target?: ChartTarget): string {
  if (point.reps === null) return 'Not recorded';
  const goal = targetFor(point, target);
  return goal === null
    ? `${point.reps} (target not recorded)`
    : `${point.reps} of ${goal} configured`;
}

function RepsTooltip({
  active,
  payload,
  target,
}: {
  active?: boolean;
  payload?: ReadonlyArray<{ payload?: unknown }>;
  target?: ChartTarget;
}) {
  const point = payload?.[0]?.payload as SessionPoint | undefined;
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
        Completed repetitions: {repsText(point, target)}
      </p>
      {point.flagged ? (
        <p className="chart-tooltip-row">
          Quality flags (recording limitation): {point.flags.join(', ')}
        </p>
      ) : null}
    </div>
  );
}

/** Bars of completed repetitions per session against the configured target. */
export function RepsTargetChart({
  points,
  target,
  reducedMotion,
  syncId,
  height = 220,
}: RepsTargetChartProps) {
  const perSession = hasPerSessionTargets(points, target);
  const protocolTarget = typeof target?.reps === 'number' ? target.reps : null;
  const showReferenceLine = !perSession && protocolTarget !== null;
  // Most recent recorded value: the only bar that gets a direct label.
  const lastIndex = points.reduce((last, p, i) => (p.reps !== null ? i : last), -1);
  // The latest per-session target dash carries the one "Configured target" word label.
  const lastTargetId = points.reduce<string | null>(
    (last, p) => (p.target !== null ? p.id : last),
    null,
  );
  const anyFlagged = points.some((p) => p.flagged && p.reps !== null);

  const ariaLabel = `Bar chart of completed repetitions (count) per session${
    showReferenceLine
      ? `, with a dashed line at the configured target of ${protocolTarget} repetitions`
      : perSession
        ? ', with a dash marking each session’s configured target'
        : ''
  }.${anyFlagged ? ' Hollow bars mark sessions with quality flags.' : ''}`;

  const animation = {
    isAnimationActive: !reducedMotion,
    animationDuration: 1400,
    animationEasing: 'ease-out' as const,
  };

  return (
    <div style={{ height }} className="w-full" role="img" aria-label={ariaLabel}>
      <ResponsiveContainer width="100%" height="100%">
        <ComposedChart
          data={points}
          syncId={syncId}
          margin={{ top: 20, right: 16, bottom: 8, left: 0 }}
        >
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
            width={54}
            tick={axisTick}
            axisLine={false}
            tickLine={false}
            allowDecimals={false}
            domain={[0, 'auto']}
            label={{
              value: 'Completed repetitions (count)',
              angle: -90,
              position: 'insideLeft',
              style: { textAnchor: 'middle' },
              ...axisLabel,
            }}
          />
          <Tooltip
            cursor={{ stroke: NEUTRAL, strokeWidth: 1, strokeDasharray: '3 3', fill: 'none' }}
            content={<RepsTooltip target={target} />}
          />
          {showReferenceLine ? (
            <ReferenceLine
              y={protocolTarget}
              stroke={NEUTRAL}
              strokeDasharray="4 4"
              strokeWidth={1}
              ifOverflow="extendDomain"
              label={{
                value: `Configured target: ${protocolTarget} reps`,
                position: 'insideTopRight',
                fill: NEUTRAL,
                fontSize: 12,
              }}
            />
          ) : null}
          <Bar
            dataKey="reps"
            name="Completed repetitions (count)"
            fill="var(--chart-1)"
            radius={[6, 6, 0, 0]}
            maxBarSize={MAX_BAR}
            {...animation}
            shape={(props: BarShapeProps) => {
              const point = props.payload as SessionPoint | undefined;
              if (!point || point.reps === null) return <g />;
              return point.flagged ? (
                <Rectangle {...props} fill="var(--card)" stroke="var(--chart-1)" strokeWidth={2} />
              ) : (
                <Rectangle {...props} fill="var(--chart-1)" stroke="none" />
              );
            }}
            label={(props: unknown) => {
              const { x, y, width, value, index } = props as {
                x?: number;
                y?: number;
                width?: number;
                value?: number | null;
                index?: number;
              };
              if (index !== lastIndex || value == null || x == null || y == null) return <g />;
              return (
                <text
                  x={x + (width ?? 0) / 2}
                  y={y - 8}
                  textAnchor="middle"
                  fontSize={13}
                  fontWeight={700}
                  fill="var(--foreground)"
                  style={{ fontVariantNumeric: 'tabular-nums' }}
                >
                  {value}
                </text>
              );
            }}
          />
          {perSession ? (
            <Scatter
              dataKey="target"
              name="Configured target (count)"
              legendType="none"
              {...animation}
              shape={(props: ScatterShapeProps) => {
                const point = props.payload as SessionPoint | undefined;
                if (props.cx == null || props.cy == null || !point || point.target === null) {
                  return <g />;
                }
                const half = MAX_BAR / 2 + 4;
                return (
                  <g>
                    <line
                      x1={props.cx - half}
                      x2={props.cx + half}
                      y1={props.cy}
                      y2={props.cy}
                      stroke={NEUTRAL}
                      strokeWidth={2}
                      strokeDasharray="4 3"
                    />
                    {point.id === lastTargetId ? (
                      <text
                        x={props.cx + half}
                        y={props.cy - 6}
                        textAnchor="end"
                        fontSize={11}
                        fill={NEUTRAL}
                      >
                        Configured target
                      </text>
                    ) : null}
                  </g>
                );
              }}
            />
          ) : null}
        </ComposedChart>
      </ResponsiveContainer>
    </div>
  );
}

/** Accessible table alternative for RepsTargetChart. */
export function RepsTargetChartTable({
  points,
  target,
}: {
  points: SessionPoint[];
  target?: ChartTarget;
}) {
  return (
    <table className="data-table">
      <caption>
        Completed repetitions per session and the configured target (counts). Quality flags mark
        recording limitations.
      </caption>
      <thead>
        <tr>
          <th scope="col">Session date</th>
          <th scope="col">Completed repetitions</th>
          <th scope="col">Configured target</th>
          <th scope="col">Quality flags</th>
        </tr>
      </thead>
      <tbody>
        {points.map((p) => {
          const goal = targetFor(p, target);
          return (
            <tr key={p.id}>
              <th scope="row">{sessionRowLabel(p)}</th>
              <td>{p.reps ?? 'Not recorded'}</td>
              <td>{goal ?? 'Not recorded'}</td>
              <td>{p.flagged ? p.flags.join(', ') : 'None'}</td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}
