import { useId, useState } from 'react';
import { ChartCard, ChartRangeControl, type ChartRange } from './ChartCard';
import type { DataSource, SessionRecord } from '@/types';
import { Activity, ChartNoAxesCombined, Gauge, Repeat } from '@/components/icon';
import { useReducedMotion } from '@/hooks/useReducedMotion';
import { SESSION_SYNC_ID, toSessionPoints, type ChartTarget } from './charts/points';
import { RepsTargetChart, RepsTargetChartTable } from './charts/RepsTargetChart';
import { AngleRangeChart, AngleRangeChartTable } from './charts/AngleRangeChart';
import { UsableFramesChart, UsableFramesChartTable } from './charts/UsableFramesChart';

interface Props {
  sessions: SessionRecord[];
  source: DataSource;
  /** Clinician-configured protocol targets; drawn neutrally when present. */
  target?: ChartTarget;
}

const DAY_MS = 86_400_000;
const PLOT_HEIGHT = 220;

const isDated = (s: SessionRecord): boolean =>
  Boolean(s.started_at) && !Number.isNaN(Date.parse(s.started_at ?? ''));

/** Filters already-loaded sessions, relative to the latest loaded session. */
function filterByRange(sessions: SessionRecord[], range: ChartRange): SessionRecord[] {
  if (range === 'all' || !sessions.length || !sessions.every(isDated)) return sessions;
  const days = range === '7d' ? 7 : 30;
  const times = sessions.map((s) => Date.parse(s.started_at ?? ''));
  const cutoff = Math.max(...times) - days * DAY_MS;
  return sessions.filter((s) => Date.parse(s.started_at ?? '') > cutoff);
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

function EmptyPlot() {
  return (
    <div className="chart-empty" role="status">
      No recorded sessions are available for this chart yet.
    </div>
  );
}

/**
 * Stored session values only, as three stacked small multiples that share one
 * range control and one crosshair (Recharts syncId). Each chart stays mounted
 * across range changes so its marks glide to the new values instead of
 * redrawing; nothing is keyed on the range or the theme.
 */
export function TrendChart({ sessions: allSessions, source, target }: Props) {
  const [range, setRange] = useState<ChartRange>('all');
  const reducedMotion = useReducedMotion();
  const rawId = useId().replace(/:/g, '');

  const allDated = allSessions.length > 0 && allSessions.every(isDated);
  // Without recorded dates there is nothing to filter on, and nothing to invent.
  const effectiveRange: ChartRange = allDated ? range : 'all';
  const points = toSessionPoints(filterByRange(allSessions, effectiveRange));

  const repsCount = points.filter((p) => p.reps !== null).length;
  const angleCount = points.filter((p) => p.angleBand !== null).length;
  const usableCount = points.filter((p) => p.usable !== null).length;
  const xAxis = allDated
    ? 'X axis: session date.'
    : 'X axis: session order (session dates were not recorded).';
  const shared =
    'Values are stored session values; missing values appear as gaps and as “Not recorded” in the table. Hollow marks show sessions with quality flags, a recording limitation.';

  // Caption sentences follow the same conditions the plots use to draw targets.
  const hasRepsTarget =
    (typeof target?.reps === 'number' && Number.isFinite(target.reps)) ||
    points.some((p) => p.target !== null);
  const hasAngleBand =
    typeof target?.angleMin === 'number' &&
    Number.isFinite(target.angleMin) &&
    typeof target?.angleMax === 'number' &&
    Number.isFinite(target.angleMax);
  const repsTargetText = hasRepsTarget
    ? 'A dashed neutral line or dash marks the configured target.'
    : 'No configured target is shown.';
  const angleTargetText = hasAngleBand
    ? 'A translucent neutral band marks the configured target range.'
    : 'No configured target is shown.';

  const plotProps = {
    points,
    target,
    reducedMotion,
    syncId: SESSION_SYNC_ID,
    height: PLOT_HEIGHT,
  };

  return (
    <div className="screen-stack">
      <div className="flex flex-wrap items-center gap-3">
        {allDated ? (
          <ChartRangeControl
            range={range}
            onRangeChange={setRange}
            label="Date range for all charts below (filters loaded sessions only)"
          />
        ) : (
          <p className="meta" role="note">
            Date filters need recorded session dates. All loaded sessions are shown.
          </p>
        )}
        <p className="meta">
          {plural(points.length, 'session')} shown. Hover or focus a chart to compare one session
          across all three.
        </p>
      </div>

      <ChartCard
        titleId={`reps-title-${rawId}`}
        title="Completed repetitions against target"
        icon={<Repeat className="size-5" />}
        caption={`Bar chart of completed repetitions from ${plural(repsCount, 'recorded session')}. ${xAxis} Y axis: completed repetitions (count). ${repsTargetText} ${shared}`}
        source={source}
        table={<RepsTargetChartTable points={points} target={target} />}
      >
        {points.length ? <RepsTargetChart {...plotProps} /> : <EmptyPlot />}
      </ChartCard>

      <ChartCard
        titleId={`angle-title-${rawId}`}
        title="Projected knee angle range per session"
        icon={<ChartNoAxesCombined className="size-5" />}
        caption={`Floating bar chart from ${plural(angleCount, 'recorded session')}; each bar spans the lowest to the highest projected knee angle in that session. ${xAxis} Y axis: projected knee angle (estimate, degrees, one decimal). Angles are estimates from one camera view. ${angleTargetText} ${shared}`}
        source={source}
        table={<AngleRangeChartTable points={points} target={target} />}
      >
        {points.length ? <AngleRangeChart {...plotProps} /> : <EmptyPlot />}
      </ChartCard>

      <ChartCard
        titleId={`usable-title-${rawId}`}
        title="Usable sampled frames per session"
        icon={<Gauge className="size-5" />}
        caption={`Line chart of usable sampled frames from ${plural(usableCount, 'recorded session')}. ${xAxis} Y axis: usable sampled frames (percent of sampled frames that passed the configured quality checks). This describes recording quality, not the exercise. ${shared}`}
        source={source}
        table={<UsableFramesChartTable points={points} />}
      >
        {points.length ? <UsableFramesChart {...plotProps} /> : <EmptyPlot />}
      </ChartCard>

      <p className="meta flex items-center gap-2">
        <Activity className="size-4" aria-hidden="true" />
        These charts use stored session values only. Angles and quality are estimates from one
        camera view; no clinical conclusion is drawn from them.
      </p>
    </div>
  );
}
