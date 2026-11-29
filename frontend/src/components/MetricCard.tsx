import type { ReactNode } from 'react';
import { Card } from '@/components/base';
import { Sparkline } from '@/components/charts/Sparkline';
import { Skeleton } from '@/components/ui/skeleton';
import '@/styles/dashboard.css';

/**
 * A headline number with an optional sparkline. There is deliberately no trend
 * or direction chip: for patient measurements a change is not good or bad in
 * itself, so no arrow or colour suggests one. A sparkline must plot the same
 * measure as the headline number above it.
 */
export function MetricCard({
  label,
  value,
  unit,
  hint,
  icon,
  sparkline,
  sparklineFlags,
  sparklineLabel,
}: {
  label: string;
  value: string | number;
  unit?: string;
  hint?: string;
  icon?: ReactNode;
  /** Optional recorded values, oldest first, drawn as a static line (no animation). Null is a gap. */
  sparkline?: (number | null)[];
  /** Parallel to `sparkline`: true where that session carries quality flags (hollow dot). */
  sparklineFlags?: boolean[];
  /** What the sparkline measures, spoken in its accessible name. Defaults to the card label. */
  sparklineLabel?: string;
}) {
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
      {sparkline ? (
        <Sparkline values={sparkline} flagged={sparklineFlags} label={sparklineLabel ?? label} />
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
