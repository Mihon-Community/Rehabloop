import type { ReactNode } from 'react';
import { SimulatedBadge } from '@/components/SimulatedBadge';
import { Activity, ChartNoAxesCombined, Gauge, Repeat } from '@/components/icon';
import { useCountUp } from '@/hooks/useCountUp';
import { useInView } from '@/hooks/useInView';

/* Every figure here is an ILLUSTRATION and is labelled as such. The count-up
   and draw-on only animate how the picture appears; none of it is a reading. */

function Card({
  icon: Icon,
  title,
  meta,
  children,
  note,
}: {
  icon: typeof Activity;
  title: string;
  meta: string;
  children: ReactNode;
  note: string;
}) {
  return (
    <div className="landing-glass wyg-card">
      <div className="landing-head flex-wrap">
        <span className="landing-chip" aria-hidden="true">
          <Icon className="size-5" />
        </span>
        <div className="min-w-0">
          <h3 className="landing-glass-title">{title}</h3>
          <p className="landing-glass-meta">{meta}</p>
        </div>
        <SimulatedBadge source="simulated" />
      </div>
      {children}
      <p className="mt-4 text-sm leading-relaxed text-[var(--muted-foreground)]">{note}</p>
    </div>
  );
}

/** Repetition count as a ring: 6 of 8 completed (illustrative). */
export function RepsCard() {
  const { ref, inView } = useInView<HTMLDivElement>();
  const reps = useCountUp(6, inView);
  const radius = 44;
  const circumference = 2 * Math.PI * radius;
  const fraction = Math.min(reps / 8, 1);
  return (
    <Card
      icon={Repeat}
      title="Repetition count"
      meta="Counted by a state machine"
      note="Repetitions come from clinician-set ranges and confidence gates, not from a generative model."
    >
      <div ref={ref} className="wyg-ring">
        <svg
          viewBox="0 0 120 120"
          role="img"
          aria-label="Illustrative ring showing 6 of 8 repetitions"
        >
          <circle cx="60" cy="60" r={radius} fill="none" stroke="var(--border)" strokeWidth="10" />
          <circle
            cx="60"
            cy="60"
            r={radius}
            fill="none"
            stroke="var(--chart-1)"
            strokeWidth="10"
            strokeLinecap="round"
            strokeDasharray={circumference}
            strokeDashoffset={circumference * (1 - fraction)}
            transform="rotate(-90 60 60)"
          />
        </svg>
        <p className="wyg-ring-value">
          <span className="tabular-nums">{Math.round(reps)}</span>
          <small> / 8</small>
        </p>
      </div>
    </Card>
  );
}

/** Usable-frames meter: 89% of sampled frames passed the checks (illustrative). */
export function UsableCard() {
  const { ref, inView } = useInView<HTMLDivElement>();
  const pct = useCountUp(89, inView);
  return (
    <Card
      icon={Gauge}
      title="Usable frames"
      meta="Measurement quality"
      note="Frames that fail the quality checks are flagged and left as gaps, so the percentage is visible next to every result."
    >
      <div ref={ref}>
        <p className="wyg-big">
          <span className="tabular-nums">{Math.round(pct)}</span>
          <small>%</small>
        </p>
        <div
          className="wyg-meter"
          role="img"
          aria-label="Illustrative meter showing 89 percent usable frames"
        >
          <span style={{ width: `${pct}%` }} />
        </div>
      </div>
    </Card>
  );
}

/** Angle range against the clinician's band, drawn on as it enters view. */
export function RangeCard() {
  const { ref, inView } = useInView<HTMLDivElement>();
  return (
    <Card
      icon={ChartNoAxesCombined}
      title="Angle range against a band"
      meta="Projected 2D estimate"
      note="A clinician-set band is drawn behind the trace as context. It is a protocol parameter, not a verdict on the movement."
    >
      <div ref={ref} data-in-view={inView}>
        <svg
          viewBox="0 0 320 130"
          className="w-full"
          role="img"
          aria-label="Illustrative angle trace over four sessions with a shaded configured band"
        >
          <rect x="0" y="34" width="320" height="42" rx="6" fill="var(--chart-1)" opacity="0.14" />
          <path d="M0 108 H320" stroke="var(--border)" />
          <path
            className="wyg-line"
            pathLength={1}
            d="M10 96 C50 92 60 52 100 56 S150 84 190 58 S250 44 310 48"
            fill="none"
            stroke="var(--chart-1)"
            strokeWidth="3.5"
            strokeLinecap="round"
          />
          {[10, 100, 190, 310].map((x, i) => (
            <circle
              key={x}
              className="wyg-dot"
              style={{ transitionDelay: `${0.5 + i * 0.18}s` }}
              cx={x}
              cy={[96, 56, 58, 48][i]}
              r="5"
              fill="var(--card)"
              stroke="var(--chart-1)"
              strokeWidth="3"
            />
          ))}
        </svg>
      </div>
    </Card>
  );
}

/** Two sessions beside each other with the signed difference between them. */
export function ComparisonStrip() {
  return (
    <div className="wyg-compare" role="group" aria-label="Illustrative comparison of two sessions">
      <span className="wyg-compare-item">
        <i style={{ background: 'var(--chart-1)' }} aria-hidden="true" />
        This session <b className="tabular-nums">72.0°</b>
      </span>
      <span className="wyg-compare-item">
        <i style={{ background: 'var(--chart-2)' }} aria-hidden="true" />
        Earlier <b className="tabular-nums">70.0°</b>
      </span>
      <span className="wyg-compare-delta tabular-nums">+2.0°</span>
    </div>
  );
}

export { Card as WygCard };
