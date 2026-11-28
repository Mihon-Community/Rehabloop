import type { ReactNode } from 'react';
import { Line, LineChart, ResponsiveContainer } from 'recharts';
import { Minus, TrendingDown, TrendingUp } from '@/components/icon';
import { Card } from '@/components/base';
import { Skeleton } from '@/components/ui/skeleton';
import '@/styles/dashboard.css';

interface Trend {
  direction: 'up' | 'down' | 'flat';
  label: string;
}

export function MetricCard({
  label,
  value,
  unit,
  hint,
  icon,
  trend,
  sparkline,
}: {
  label: string;
  value: string | number;
  unit?: string;
  hint?: string;
  icon?: ReactNode;
  trend?: Trend;
  /** Optional recorded values, drawn as a static line (no animation). */
  sparkline?: number[];
}) {
  const trendIcon =
    trend?.direction === 'up' ? (
      <TrendingUp className="size-3.5" aria-hidden="true" />
    ) : trend?.direction === 'down' ? (
      <TrendingDown className="size-3.5" aria-hidden="true" />
    ) : (
      <Minus className="size-3.5" aria-hidden="true" />
    );

  return (
    <Card className="metric-card metric-card-aurora gap-1 p-4">
      <div className="metric-card-head">
        <span className="metric-label">{label}</span>
        {icon ? <span className="icon-chip">{icon}</span> : null}
      </div>
      <span className="metric-numeral tabular-nums">
        {value}
        {unit ? <small>{unit}</small> : null}
      </span>
      {trend ? (
        <span className={`trend-chip trend-chip-${trend.direction}`}>
          {trendIcon}
          {trend.label}
        </span>
      ) : null}
      {sparkline && sparkline.length > 1 ? (
        <div className="h-8 w-full" aria-hidden="true">
          <ResponsiveContainer width="100%" height="100%">
            <LineChart data={sparkline.map((v, i) => ({ i, v }))}>
              <Line
                type="monotone"
                dataKey="v"
                stroke="var(--chart-1)"
                strokeWidth={2}
                dot={false}
                isAnimationActive={false}
              />
            </LineChart>
          </ResponsiveContainer>
        </div>
      ) : null}
      {hint ? <span className="meta">{hint}</span> : null}
    </Card>
  );
}

/** Loading placeholder with the same footprint as a MetricCard. */
export function MetricCardSkeleton() {
  return (
    <Card className="metric-card gap-2 p-4" aria-hidden="true">
      <div className="metric-card-head">
        <Skeleton className="h-4 w-24" />
        <Skeleton className="size-10 rounded-[14px]" />
      </div>
      <Skeleton className="h-8 w-20" />
      <Skeleton className="h-3 w-28" />
    </Card>
  );
}
