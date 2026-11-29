import { useEffect, useMemo, useRef } from 'react';
import { useReducedMotion } from '@/hooks/useReducedMotion';

/* Illustrative, SIMULATED trace: three smooth repetitions between 72 and 118
   degrees. It is generated from a formula, not from any recording, and the card
   around it says so. The animation only shows the trace being drawn. */
const MIN_DEG = 72;
const MAX_DEG = 118;
const REPS = 3;
const WIDTH = 420;
const TOP = 20;
const BOTTOM = 120;
const LOOP_MS = 7000;
const HOLD_MS = 900;

function simulatedAngle(u: number): number {
  const wave = 0.5 - 0.5 * Math.cos(2 * Math.PI * REPS * u);
  return MIN_DEG + (MAX_DEG - MIN_DEG) * wave;
}

const yFor = (deg: number) => BOTTOM - ((deg - MIN_DEG) / (MAX_DEG - MIN_DEG)) * (BOTTOM - TOP);

/** The angle trace drawn live, with a moving point and a plain-text readout. */
export function HeroTrace() {
  const reduced = useReducedMotion();
  const pathRef = useRef<SVGPathElement>(null);
  const dotRef = useRef<SVGCircleElement>(null);
  const readoutRef = useRef<HTMLSpanElement>(null);

  const d = useMemo(() => {
    const samples = 120;
    let out = '';
    for (let i = 0; i <= samples; i += 1) {
      const u = i / samples;
      out += `${i === 0 ? 'M' : 'L'}${(u * WIDTH).toFixed(1)} ${yFor(simulatedAngle(u)).toFixed(1)} `;
    }
    return out.trim();
  }, []);

  useEffect(() => {
    const path = pathRef.current;
    const dot = dotRef.current;
    const readout = readoutRef.current;
    if (!path || !dot || !readout) return undefined;

    const render = (u: number) => {
      const deg = simulatedAngle(u);
      path.style.strokeDashoffset = String(1 - u);
      dot.setAttribute('cx', String(u * WIDTH));
      dot.setAttribute('cy', String(yFor(deg)));
      readout.textContent = `${Math.round(deg)}°`;
    };

    if (reduced) {
      // Final state, no motion: the whole trace at its first peak.
      render(1 / (2 * REPS));
      path.style.strokeDashoffset = '0';
      return undefined;
    }

    let frame = 0;
    let visible = true;
    const observer =
      typeof IntersectionObserver === 'undefined'
        ? null
        : new IntersectionObserver((entries) => {
            visible = entries.some((entry) => entry.isIntersecting);
          });
    observer?.observe(path);
    const start = performance.now();
    const tick = (now: number) => {
      if (visible && !document.hidden) {
        const t = (now - start) % (LOOP_MS + HOLD_MS);
        render(Math.min(t / LOOP_MS, 1));
      }
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(frame);
      observer?.disconnect();
    };
  }, [reduced]);

  return (
    <div className="hero-trace">
      <p className="hero-trace-readout">
        <span ref={readoutRef} className="hero-trace-number tabular-nums">
          118°
        </span>
        <span className="hero-trace-caption">simulated projected angle</span>
      </p>
      <svg
        viewBox={`0 0 ${WIDTH} 150`}
        className="mt-2 w-full"
        role="img"
        aria-label="Illustrative simulated knee angle trace over time, three repetitions between 72 and 118 degrees"
      >
        <path d={`M0 ${BOTTOM + 8} H${WIDTH}`} stroke="var(--border)" strokeWidth="1" />
        <path d={d} fill="none" stroke="var(--border)" strokeWidth="2" strokeLinecap="round" />
        <path
          ref={pathRef}
          d={d}
          pathLength={1}
          fill="none"
          stroke="var(--chart-1)"
          strokeWidth="3"
          strokeLinecap="round"
          strokeDasharray="1"
          strokeDashoffset="0"
        />
        <circle ref={dotRef} cx={WIDTH / 12} cy={TOP} r="6" fill="var(--chart-1)" />
      </svg>
    </div>
  );
}
