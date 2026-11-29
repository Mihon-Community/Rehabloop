import { useEffect, useRef, useState, type ReactNode } from 'react';
import { cn } from '@/lib/utils';
import { useReducedMotion } from '@/hooks/useReducedMotion';

/* One observer shared by every Reveal on the page (the landing page mounts
   about 14) instead of one each. Callbacks are keyed by node and dropped as
   soon as their node has been revealed or unmounted. */
const callbacks = new WeakMap<Element, () => void>();
let sharedObserver: IntersectionObserver | null = null;

function getObserver(): IntersectionObserver {
  if (!sharedObserver) {
    sharedObserver = new IntersectionObserver(
      (entries, observer) => {
        for (const entry of entries) {
          if (!entry.isIntersecting) continue;
          callbacks.get(entry.target)?.();
          callbacks.delete(entry.target);
          observer.unobserve(entry.target);
        }
      },
      { threshold: 0.12 },
    );
  }
  return sharedObserver;
}

/** CSS-only entrance reveal with a timeout safety net so content never stays hidden. */
export function Reveal({
  children,
  className,
  delay = 0,
}: {
  children: ReactNode;
  className?: string;
  delay?: number;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(false);
  const reduced = useReducedMotion();

  useEffect(() => {
    if (reduced) {
      setVisible(true);
      return undefined;
    }
    const node = ref.current;
    if (!node || typeof IntersectionObserver === 'undefined') {
      setVisible(true);
      return undefined;
    }
    const observer = getObserver();
    const reveal = () => setVisible(true);
    callbacks.set(node, reveal);
    observer.observe(node);
    // Safety net: content is never left hidden if the observer never fires.
    const safetyNet = window.setTimeout(reveal, 1200);
    return () => {
      callbacks.delete(node);
      observer.unobserve(node);
      window.clearTimeout(safetyNet);
    };
  }, [reduced]);

  return (
    <div
      ref={ref}
      className={cn('reveal', visible && 'is-visible', className)}
      style={reduced ? undefined : { animationDelay: `${delay}ms` }}
    >
      {children}
    </div>
  );
}
