import { useEffect, useRef, useState } from 'react';
import { useReducedMotion } from './useReducedMotion';

/**
 * True once the referenced element has scrolled into view (and stays true).
 * With reduced motion, or where IntersectionObserver is missing, it is true
 * from the start so nothing is left in a pre-animation state.
 */
export function useInView<T extends Element>(rootMargin = '0px 0px -10% 0px') {
  const ref = useRef<T>(null);
  const reduced = useReducedMotion();
  const [inView, setInView] = useState(false);

  useEffect(() => {
    if (reduced || typeof IntersectionObserver === 'undefined') {
      setInView(true);
      return undefined;
    }
    const node = ref.current;
    if (!node) return undefined;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setInView(true);
          observer.disconnect();
        }
      },
      { rootMargin, threshold: 0.2 },
    );
    observer.observe(node);
    // Safety net so content is never stuck mid-state if the observer never fires.
    const timer = window.setTimeout(() => setInView(true), 4000);
    return () => {
      observer.disconnect();
      window.clearTimeout(timer);
    };
  }, [reduced, rootMargin]);

  return { ref, inView };
}
