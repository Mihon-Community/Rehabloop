import type { ReactNode } from 'react';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { ChartNoAxesCombined, TableProperties } from '@/components/icon';
import { SimulatedBadge } from './SimulatedBadge';
import type { DataSource } from '@/types';
import '@/styles/charts.css';

export type ChartRange = '7d' | '30d' | 'all';

const RANGES: Array<{ id: ChartRange; label: string }> = [
  { id: '7d', label: '7d' },
  { id: '30d', label: '30d' },
  { id: 'all', label: 'All' },
];

/**
 * Range chips that filter already-loaded sessions. Rendered once above a group
 * of chart cards so one choice drives every chart.
 */
export function ChartRangeControl({
  range,
  onRangeChange,
  ranges = RANGES.map((r) => r.id),
  label = 'Date range (filters loaded sessions only)',
}: {
  range: ChartRange;
  onRangeChange: (range: ChartRange) => void;
  /** Which chips to offer; defaults to all three. */
  ranges?: ChartRange[];
  label?: string;
}) {
  const offered = RANGES.filter((r) => ranges.includes(r.id));
  return (
    <>
      <div className="chart-range" role="group" aria-label={label}>
        {offered.map((r) => (
          <button
            key={r.id}
            type="button"
            className="chart-range-chip"
            aria-pressed={range === r.id}
            onClick={() => onRangeChange(r.id)}
          >
            {r.label}
          </button>
        ))}
      </div>
      <p className="sr-only" role="status" aria-live="polite">
        Range: {RANGES.find((r) => r.id === range)?.label}
      </p>
    </>
  );
}

interface ChartCardProps {
  titleId: string;
  title: string;
  icon: ReactNode;
  caption: string;
  source: DataSource;
  /** The plot; it sets its own height and carries its own role="img" label. */
  children: ReactNode;
  table: ReactNode;
}

export function ChartCard({
  titleId,
  title,
  icon,
  caption,
  source,
  children,
  table,
}: ChartCardProps) {
  return (
    <Tabs defaultValue="chart" asChild>
      <section className="card chart-card card-chart-paper" aria-labelledby={titleId}>
        <div className="card-chart-head flex-wrap">
          <span className="icon-chip" aria-hidden="true">
            {icon}
          </span>
          <div className="min-w-0">
            <h2 id={titleId} className="card-chart-title">
              {title}
            </h2>
            <SimulatedBadge source={source} />
          </div>
          <TabsList className="ml-auto" aria-label={`${title} view`}>
            <TabsTrigger value="chart">
              <ChartNoAxesCombined className="size-4" aria-hidden="true" />
              Chart
            </TabsTrigger>
            <TabsTrigger value="table">
              <TableProperties className="size-4" aria-hidden="true" />
              Data table
            </TabsTrigger>
          </TabsList>
        </div>
        {/* forceMount keeps the plot mounted while the table tab is open, so a
            range change made meanwhile still animates instead of redrawing. */}
        <TabsContent value="chart" forceMount className="data-[state=inactive]:hidden">
          <figure>
            <figcaption className="meta mb-3">
              {caption} Use the Data table tab for exact values.
            </figcaption>
            <div className="chart-well w-full">{children}</div>
          </figure>
        </TabsContent>
        {/* The table cannot usefully squeeze below about 30rem, so it scrolls
          sideways within the card rather than widening the page. */}
        <TabsContent value="table" className="overflow-x-auto">
          {table}
        </TabsContent>
      </section>
    </Tabs>
  );
}
