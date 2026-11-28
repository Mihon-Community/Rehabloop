import { cloneElement } from 'react';
import { useLocation, useOutlet } from 'react-router-dom';
import { AnimatePresence, MotionConfig, motion } from 'motion/react';
import { useReducedMotion } from '@/hooks/useReducedMotion';

const EASE = [0.22, 1, 0.36, 1] as const;

/**
 * Route-level transition: opacity plus an 8px rise. Only the page chrome
 * animates; measured values are never tweened. The outlet element is captured
 * per pathname so the exiting page keeps its own content.
 */
export function PageTransition() {
  const { pathname } = useLocation();
  const outlet = useOutlet();
  const reduced = useReducedMotion();

  const enter = reduced ? { duration: 0 } : { duration: 0.3, ease: EASE };
  const leave = reduced ? { duration: 0 } : { duration: 0.12, ease: EASE };

  return (
    <MotionConfig reducedMotion="user">
      <AnimatePresence mode="wait" initial={false}>
        <motion.div
          key={pathname}
          initial={reduced ? false : { opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0, transition: enter }}
          exit={reduced ? { opacity: 1 } : { opacity: 0, transition: leave }}
        >
          {outlet ? cloneElement(outlet, { key: pathname }) : null}
        </motion.div>
      </AnimatePresence>
    </MotionConfig>
  );
}
