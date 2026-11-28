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

/** Branded glass tooltip shared by every chart. */
export function ChartTooltip({
  active,
  payload,
  label,
  formatValue,
}: {
  active?: boolean;
  payload?: ReadonlyArray<{
    value?: number | string | null;
    color?: string;
    name?: number | string;
  }>;
  label?: number | string;
  formatValue: (value: number | string, name?: string) => string;
}) {
  if (!active || !payload?.length) return null;
  return (
    <div className="chart-tooltip">
      <p className="chart-tooltip-label">Session on {label}</p>
      {payload.map((entry, index) =>
        entry.value == null ? null : (
          <p className="chart-tooltip-row" key={index}>
            <span
              className="chart-tooltip-dot"
              style={{ background: entry.color }}
              aria-hidden="true"
            />
            {formatValue(entry.value, entry.name === undefined ? undefined : String(entry.name))}
          </p>
        ),
      )}
    </div>
  );
}

/** Optional legend; single-series charts should omit it. */
export function ChartLegend({ items }: { items: Array<{ label: string; color: string }> }) {
  return (
    <ul className="chart-legend" aria-label="Legend">
      {items.map((item) => (
        <li className="chart-legend-item" key={item.label}>
          <span
            className="chart-legend-swatch"
            style={{ background: item.color }}
            aria-hidden="true"
          />
          {item.label}
        </li>
      ))}
    </ul>
  );
}

interface ChartCardProps {
  titleId: string;
  title: string;
  icon: ReactNode;
  caption: string;
  ariaLabel: string;
  source: DataSource;
  range: ChartRange;
  onRangeChange: (range: ChartRange) => void;
  children: ReactNode;
  table: ReactNode;
}

export function ChartCard({
  titleId,
  title,
  icon,
  caption,
  ariaLabel,
  source,
  range,
  onRangeChange,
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
        <div
          className="chart-range"
          role="group"
          aria-label="Date range (filters loaded sessions only)"
        >
          {RANGES.map((r) => (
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
        <TabsContent value="chart">
          <figure>
            <figcaption className="meta mb-3">{caption}</figcaption>
            <div
              className="chart-well h-60 w-full"
              role="group"
              aria-label={`${ariaLabel}. Use the Data table tab for exact values.`}
            >
              {children}
            </div>
          </figure>
        </TabsContent>
        {/* The table cannot usefully squeeze below about 30rem, so it scrolls
          sideways within the card rather than widening the page. */}
        <TabsContent value="table" className="overflow-x-auto">
          <p className="meta mb-3">{caption}</p>
          {table}
        </TabsContent>
      </section>
    </Tabs>
  );
}
