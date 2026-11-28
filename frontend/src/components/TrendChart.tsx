import { useId, useState } from 'react';
import {
  Area,
  Bar,
  BarChart,
  CartesianGrid,
  ComposedChart,
  Line,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { ChartCard, ChartTooltip, type ChartRange } from './ChartCard';
import type { DataSource, SessionRecord } from '@/types';
import { formatSessionDate, shortDateLabel } from '@/lib/format';
import { Activity, ChartNoAxesCombined, Gauge } from '@/components/icon';

// Both charts plot a SINGLE series, so both use var(--chart-1) only. Slot 2 is
// reserved for the Recovery Twin comparison.
interface Props {
  sessions: SessionRecord[];
  source: DataSource;
}

const DAY_MS = 86_400_000;

/** Filters already-loaded sessions, relative to the latest loaded session. */
function filterByRange(sessions: SessionRecord[], range: ChartRange): SessionRecord[] {
  if (range === 'all' || !sessions.length) return sessions;
  const days = range === '7d' ? 7 : 30;
  // Without dates there is nothing to filter on, and nothing to invent: show all.
  const times = sessions.map((s) => Date.parse(s.started_at ?? '')).filter((t) => !Number.isNaN(t));
  if (times.length < sessions.length) return sessions;
  const cutoff = Math.max(...times) - days * DAY_MS;
  return sessions.filter((s) => Date.parse(s.started_at ?? '') > cutoff);
}

function toPoints(list: SessionRecord[]) {
  return list.map((session, index) => ({
    // An undated record is labelled by its position, never given a made-up date.
    date: session.started_at ? formatSessionDate(session.started_at) : `Session ${index + 1}`,
    reps: session.completed_reps ?? null,
    quality: session.usable_frame_pct ?? null,
    status: session.status,
  }));
}

function makeTable(rows: SessionRecord[]) {
  return (
    <table className="data-table">
      <caption>Recorded session values (repetitions are counts; quality is a percentage)</caption>
      <thead>
        <tr>
          <th scope="col">Date</th>
          <th scope="col">Completed reps (count)</th>
          <th scope="col">Usable frames (%)</th>
          <th scope="col">Status</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((session) => (
          <tr key={session.id}>
            <td>{formatSessionDate(session.started_at)}</td>
            <td>{session.completed_reps ?? 'not reported'}</td>
            <td>
              {session.usable_frame_pct !== undefined
                ? `${session.usable_frame_pct}%`
                : 'not reported'}
            </td>
            <td>{session.status}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

const axisTick = { fill: 'var(--muted-foreground)', fontSize: 12 };
const axisLabel = { fill: 'var(--muted-foreground)', fontSize: 12 };
const gridStroke = 'var(--chart-paper)';

/** Stored session values only. Two complementary views with table alternatives. */
export function TrendChart({ sessions: allSessions, source }: Props) {
  const [repRange, setRepRange] = useState<ChartRange>('all');
  const [qualityRange, setQualityRange] = useState<ChartRange>('all');
  const rawId = useId().replace(/:/g, '');
  const lineTitleId = `reps-title-${rawId}`;
  const barTitleId = `quality-title-${rawId}`;
  const gradientId = `reps-fill-${rawId}`;

  const repSessions = filterByRange(allSessions, repRange);
  const qualitySessions = filterByRange(allSessions, qualityRange);
  const repData = toPoints(repSessions);
  const qualityData = toPoints(qualitySessions);
  const repCount = repData.filter((point) => point.reps !== null).length;
  const qualityCount = qualityData.filter((point) => point.quality !== null).length;
  // Most recent reported value: the only point that gets a direct label.
  const lastRepIndex = repData.reduce((last, point, i) => (point.reps !== null ? i : last), -1);

  return (
    <div className="screen-stack">
      <ChartCard
        titleId={lineTitleId}
        title="Completed repetitions over time"
        icon={<ChartNoAxesCombined className="size-5" />}
        caption={`Line chart of completed repetitions from ${repCount} recorded session${repCount === 1 ? '' : 's'}. X axis: session date. Y axis: repetitions (count). Missing values appear as gaps and as “not reported” in the table.`}
        ariaLabel="Line chart of completed repetitions by session date"
        source={source}
        range={repRange}
        onRangeChange={setRepRange}
        table={makeTable(repSessions)}
      >
        {repCount ? (
          <ResponsiveContainer width="100%" height="100%">
            <ComposedChart data={repData} margin={{ top: 16, right: 16, bottom: 8, left: 0 }}>
              <defs>
                <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="var(--chart-1)" stopOpacity={0.3} />
                  <stop offset="100%" stopColor="var(--chart-1)" stopOpacity={0} />
                </linearGradient>
              </defs>
              <CartesianGrid stroke={gridStroke} strokeDasharray="3 5" vertical={false} />
              <XAxis
                dataKey="date"
                tick={axisTick}
                axisLine={false}
                tickLine={false}
                tickFormatter={shortDateLabel}
                interval="preserveStartEnd"
                minTickGap={16}
                label={{
                  value: 'Session date',
                  position: 'insideBottom',
                  offset: -4,
                  ...axisLabel,
                }}
              />
              <YAxis
                width={54}
                tick={axisTick}
                axisLine={false}
                tickLine={false}
                label={{ value: 'Reps (count)', angle: -90, position: 'insideLeft', ...axisLabel }}
                allowDecimals={false}
              />
              {/* Hairline dashed crosshair; no legend because one series is
                  already named by the card title. */}
              <Tooltip
                cursor={{
                  stroke: 'var(--muted-foreground)',
                  strokeWidth: 1,
                  strokeDasharray: '3 3',
                }}
                content={
                  <ChartTooltip formatValue={(value) => `Completed reps: ${value} repetitions`} />
                }
              />
              <Area
                type="monotone"
                dataKey="reps"
                stroke="none"
                fill={`url(#${gradientId})`}
                connectNulls={false}
                isAnimationActive={false}
                animationDuration={450}
                legendType="none"
              />
              <Line
                type="monotone"
                dataKey="reps"
                name="Completed repetitions (count)"
                stroke="var(--chart-1)"
                strokeWidth={2.5}
                dot={{ r: 4, fill: 'var(--chart-1)', stroke: 'var(--card)', strokeWidth: 2 }}
                activeDot={{ r: 6, stroke: 'var(--card)', strokeWidth: 2 }}
                connectNulls={false}
                isAnimationActive={false}
                animationDuration={450}
                label={(props: unknown) => {
                  const { x, y, value, index } = props as {
                    x?: number;
                    y?: number;
                    value?: number | null;
                    index?: number;
                  };
                  if (index !== lastRepIndex || value == null || x == null || y == null) {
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
                      {value}
                    </text>
                  );
                }}
              />
            </ComposedChart>
          </ResponsiveContainer>
        ) : (
          <div className="chart-empty" role="status">
            No chart data is available yet.
          </div>
        )}
      </ChartCard>

      <ChartCard
        titleId={barTitleId}
        title="Measurement quality by session"
        icon={<Gauge className="size-5" />}
        caption={`Bar chart of usable frames from ${qualityCount} recorded session${qualityCount === 1 ? '' : 's'}. X axis: session date. Y axis: usable frames (%). Missing values appear as “not reported” in the table.`}
        ariaLabel="Bar chart of usable frame percentage by session date"
        source={source}
        range={qualityRange}
        onRangeChange={setQualityRange}
        table={makeTable(qualitySessions)}
      >
        {qualityCount ? (
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={qualityData} margin={{ top: 16, right: 16, bottom: 8, left: 0 }}>
              <CartesianGrid stroke={gridStroke} strokeDasharray="3 5" vertical={false} />
              <XAxis
                dataKey="date"
                tick={axisTick}
                axisLine={false}
                tickLine={false}
                tickFormatter={shortDateLabel}
                interval="preserveStartEnd"
                minTickGap={16}
                label={{
                  value: 'Session date',
                  position: 'insideBottom',
                  offset: -4,
                  ...axisLabel,
                }}
              />
              <YAxis
                width={54}
                tick={axisTick}
                axisLine={false}
                tickLine={false}
                tickFormatter={(value: number) => `${value}%`}
                label={{
                  value: 'Usable frames (%)',
                  angle: -90,
                  position: 'insideLeft',
                  ...axisLabel,
                }}
              />
              <Tooltip
                cursor={{ fill: 'var(--muted-bg)', fillOpacity: 0.5 }}
                content={<ChartTooltip formatValue={(value) => `Usable frames: ${value}%`} />}
              />
              <Bar
                dataKey="quality"
                name="Usable frames (%)"
                fill="var(--chart-1)"
                radius={[6, 6, 0, 0]}
                maxBarSize={36}
                isAnimationActive={false}
                animationDuration={450}
              />
            </BarChart>
          </ResponsiveContainer>
        ) : (
          <div className="chart-empty" role="status">
            No quality data is available yet.
          </div>
        )}
      </ChartCard>

      <p className="meta flex items-center gap-2">
        <Activity className="size-4" aria-hidden="true" />
        Both charts use stored session values only. Angles and quality are estimates from one camera
        view; no clinical conclusion is drawn from them.
      </p>
    </div>
  );
}
