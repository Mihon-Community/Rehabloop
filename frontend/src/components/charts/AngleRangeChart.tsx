import {
  Bar,
  CartesianGrid,
  ComposedChart,
  Rectangle,
  ReferenceArea,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
  type BarShapeProps,
} from 'recharts';
import { shortDateLabel } from '@/lib/format';
import { sessionRowLabel, type ChartTarget, type SessionPoint } from './points';

/**
 * Floating range bar per session: lowest to highest projected knee angle.
 * One series, so only var(--chart-1). The configured target range is a neutral
 * translucent band behind the bars; flagged sessions are drawn hollow (dashed
 * outline, card fill) rather than in another hue.
 */

interface AngleRangeChartProps {
  points: SessionPoint[];
  target?: ChartTarget;
  reducedMotion: boolean;
  syncId?: string;
  height?: number;
}

const axisTick = { fill: 'var(--muted-foreground)', fontSize: 12 };
const axisLabel = { fill: 'var(--muted-foreground)', fontSize: 12 };
const PAD_DEG = 10;
const STEP_DEG = 10;

/** Both ends of the configured target range, or null when either is missing. */
function targetRange(target?: ChartTarget): [number, number] | null {
  if (
    typeof target?.angleMin !== 'number' ||
    typeof target.angleMax !== 'number' ||
    !Number.isFinite(target.angleMin) ||
    !Number.isFinite(target.angleMax)
  ) {
    return null;
  }
  return [Math.min(target.angleMin, target.angleMax), Math.max(target.angleMin, target.angleMax)];
}

const jointOf = (point: SessionPoint): string => point.joint ?? 'knee';

/** Padded y domain, rounded to 10 degrees, that always includes the target band. */
function angleDomain(points: SessionPoint[], band: [number, number] | null): [number, number] {
  const values = points.flatMap((p) => (p.angleBand ? p.angleBand : []));
  if (band) values.push(...band);
  if (!values.length) return [0, 180];
  const lowest = Math.min(...values);
  const highest = Math.max(...values);
  const lo = Math.floor((lowest - PAD_DEG) / STEP_DEG) * STEP_DEG;
  const hi = Math.ceil((highest + PAD_DEG) / STEP_DEG) * STEP_DEG;
  return [lowest >= 0 ? Math.max(0, lo) : lo, hi];
}

function rangeText(point: SessionPoint): string {
  return point.angleBand
    ? `${point.angleBand[0]} to ${point.angleBand[1]} degrees (estimate)`
    : 'not recorded';
}

function AngleTooltip({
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
        {point.dated ? `Session on ${point.label}` : sessionRowLabel(point)}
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
        Projected {jointOf(point)} angle range: {rangeText(point)}
      </p>
      {point.flagged ? (
        <p className="chart-tooltip-row">Quality flags: {point.flags.join(', ')}</p>
      ) : null}
    </div>
  );
}

function RangeBarShape(props: BarShapeProps) {
  const { x, y, width, height } = props;
  const point = props.payload as SessionPoint | undefined;
  if (point?.flagged) {
    return (
      <Rectangle
        x={x}
        y={y}
        width={width}
        height={height}
        radius={999}
        fill="var(--card)"
        stroke="var(--chart-1)"
        strokeWidth={1.5}
        strokeDasharray="4 3"
      />
    );
  }
  return <Rectangle x={x} y={y} width={width} height={height} radius={999} fill="var(--chart-1)" />;
}

export function AngleRangeChart({
  points,
  target,
  reducedMotion,
  syncId,
  height = 220,
}: AngleRangeChartProps) {
  const band = targetRange(target);
  const domain = angleDomain(points, band);
  const recorded = points.filter((p) => p.angleBand).length;
  const flagged = points.filter((p) => p.flagged && p.angleBand).length;
  // Most recent session with a recorded range: the only point that gets a direct label.
  const lastIndex = points.reduce((last, p, i) => (p.angleBand ? i : last), -1);

  const ariaLabel = [
    `Floating bar chart of projected knee angle range (estimate, degrees) from ${recorded} recorded session${recorded === 1 ? '' : 's'}; each bar spans the lowest to the highest angle in that session`,
    band
      ? `A neutral band marks the configured target range, ${band[0]} to ${band[1]} degrees`
      : '',
    flagged
      ? `${flagged} session${flagged === 1 ? '' : 's'} with quality flags drawn as hollow dashed bars`
      : '',
  ]
    .filter(Boolean)
    .join('. ');

  return (
    <div role="img" aria-label={ariaLabel} style={{ height, width: '100%' }}>
      <ResponsiveContainer width="100%" height="100%">
        <ComposedChart
          data={points}
          syncId={syncId}
          margin={{ top: 22, right: 16, bottom: 8, left: 0 }}
        >
          <CartesianGrid stroke="var(--border)" vertical={false} />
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
            domain={domain}
            allowDataOverflow={false}
            tick={axisTick}
            axisLine={false}
            tickLine={false}
            tickFormatter={(value: number) => `${value}°`}
            label={{
              value: `Projected ${points[0]?.joint ?? 'knee'} angle (estimate, degrees)`,
              angle: -90,
              position: 'insideLeft',
              style: { textAnchor: 'middle' },
              ...axisLabel,
            }}
          />
          {band ? (
            <ReferenceArea
              y1={band[0]}
              y2={band[1]}
              fill="var(--muted-foreground)"
              fillOpacity={0.1}
              stroke="none"
              zIndex={-60}
              label={{
                value: 'Configured target range',
                position: 'insideTopRight',
                fill: 'var(--muted-foreground)',
                fontSize: 11,
              }}
            />
          ) : null}
          <Tooltip
            cursor={{ stroke: 'var(--muted-foreground)', strokeWidth: 1, strokeDasharray: '3 3' }}
            content={<AngleTooltip />}
          />
          <Bar
            dataKey="angleBand"
            name={`Projected ${points[0]?.joint ?? 'knee'} angle range (estimate, degrees)`}
            fill="var(--chart-1)"
            maxBarSize={18}
            minPointSize={3}
            shape={RangeBarShape}
            isAnimationActive={!reducedMotion}
            animationDuration={1400}
            animationEasing="ease-out"
            label={(props: unknown) => {
              const {
                x,
                y,
                width,
                height: barHeight,
                index,
              } = props as {
                x?: number;
                y?: number;
                width?: number;
                height?: number;
                index?: number;
              };
              const point = index === undefined ? undefined : points[index];
              if (index !== lastIndex || !point?.angleBand || x == null || y == null) {
                return <g />;
              }
              const top = Math.min(y, y + (barHeight ?? 0));
              return (
                <text
                  x={x + (width ?? 0) / 2}
                  y={top - 8}
                  textAnchor="middle"
                  fontSize={12}
                  fontWeight={700}
                  fill="var(--foreground)"
                  style={{ fontVariantNumeric: 'tabular-nums' }}
                >
                  {`${point.angleBand[0]}–${point.angleBand[1]}°`}
                </text>
              );
            }}
          />
        </ComposedChart>
      </ResponsiveContainer>
    </div>
  );
}

export function AngleRangeChartTable({
  points,
  target,
}: {
  points: SessionPoint[];
  target?: ChartTarget;
}) {
  const band = targetRange(target);
  return (
    <table className="data-table">
      <caption>
        Projected {points[0]?.joint ?? 'knee'} angle range per session (estimate, degrees, one
        decimal)
        {band ? `. Configured target range: ${band[0]} to ${band[1]} degrees` : ''}
      </caption>
      <thead>
        <tr>
          <th scope="col">Session date</th>
          <th scope="col">Lowest angle (deg)</th>
          <th scope="col">Highest angle (deg)</th>
          <th scope="col">Quality flags</th>
        </tr>
      </thead>
      <tbody>
        {points.map((point) => (
          <tr key={point.id}>
            <th scope="row">{sessionRowLabel(point)}</th>
            <td>{point.angleMin ?? 'Not recorded'}</td>
            <td>{point.angleMax ?? 'Not recorded'}</td>
            <td>{point.flagged ? point.flags.join(', ') : 'None'}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
