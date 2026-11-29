import { useId, type ReactNode } from 'react';
import { Reveal } from '@/components/Reveal';
import { cn } from '@/lib/utils';

/**
 * One titled section of an app page, in the same shape as the landing page's
 * sections: a pill kicker, a display heading, an optional standfirst, then the
 * content, with both revealed as they scroll into view. `band` tints the block
 * so alternating sections separate without a hard line.
 */
export function PageSection({
  kicker,
  title,
  lead,
  badge,
  band = false,
  id,
  className,
  children,
}: {
  kicker: string;
  title: string;
  lead?: ReactNode;
  badge?: ReactNode;
  band?: boolean;
  id?: string;
  className?: string;
  children: ReactNode;
}) {
  const headingId = `${useId().replace(/:/g, '')}-heading`;
  return (
    <section
      id={id}
      aria-labelledby={headingId}
      className={cn('page-section', band && 'page-band', className)}
    >
      <Reveal>
        <p className="section-kicker">{kicker}</p>
        <div className="flex flex-wrap items-center gap-3">
          <h2 id={headingId} className="page-h2">
            {title}
          </h2>
          {badge}
        </div>
        {lead ? <p className="page-lead">{lead}</p> : null}
      </Reveal>
      <Reveal className="page-section-body" delay={60}>
        {children}
      </Reveal>
    </section>
  );
}
