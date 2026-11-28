import * as React from 'react';
import { cn } from '@/lib/utils';
import '@/styles/ui-primitives.css';

/** Loading placeholder. Shimmer is static under prefers-reduced-motion. */
const Skeleton = React.forwardRef<HTMLDivElement, React.HTMLAttributes<HTMLDivElement>>(
  ({ className, ...props }, ref) => (
    <div
      ref={ref}
      aria-hidden="true"
      className={cn('ui-skeleton rounded-xl bg-[var(--muted-bg)]', className)}
      {...props}
    />
  ),
);
Skeleton.displayName = 'Skeleton';

export { Skeleton };
