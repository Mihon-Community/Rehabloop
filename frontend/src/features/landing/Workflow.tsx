import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import {
  Box,
  Camera,
  CalendarClock,
  ChartNoAxesCombined,
  ClipboardList,
  Gauge,
  Video,
  Activity,
  type IconComponent,
} from '@/components/icon';

interface WorkflowStep {
  id: string;
  title: string;
  text: string;
  icon: IconComponent;
}

/* The real flow of the prototype, in order. Wording is about measurement only. */
const STEPS: WorkflowStep[] = [
  {
    id: 'protocol',
    title: 'Clinician sets a protocol',
    text: 'The exercise, target range and rest range are entered by the clinician. Every save creates a new protocol version.',
    icon: ClipboardList,
  },
  {
    id: 'setup',
    title: 'Patient sets up the camera',
    text: 'Side-on, with the full leg in frame. A framing checklist and live quality status come before any measurement.',
    icon: Camera,
  },
  {
    id: 'record',
    title: 'Records the exercise',
    text: 'With consent, a single camera samples frames while the patient does the prescribed movement. Raw video is not stored by default.',
    icon: Video,
  },
  {
    id: 'angle',
    title: 'Keypoints become a projected angle',
    text: 'A pretrained pose model finds hip, knee and ankle. Plain geometry turns them into a projected 2D knee angle, and a state machine counts repetitions.',
    icon: Activity,
  },
  {
    id: 'quality',
    title: 'Quality checks flag unusable frames',
    text: 'Low-confidence frames are flagged and appear as labelled gaps. They are never filled in.',
    icon: Gauge,
  },
  {
    id: 'result',
    title: 'Result page with charts and a summary',
    text: 'Repetitions, angle range and usable frames appear as charts and a table, with a text summary limited to the measured numbers.',
    icon: ChartNoAxesCombined,
  },
  {
    id: 'replay',
    title: 'Movement Replay replay and comparison',
    text: 'A schematic replay of the recorded angle, scrubbed frame by frame, set beside an earlier session at the same moments.',
    icon: Box,
  },
  {
    id: 'review',
    title: 'Clinician reviews the follow-up record',
    text: 'Dated sessions on the same protocol version, side by side. The clinician interprets them; nothing changes automatically.',
    icon: CalendarClock,
  },
];

const T = { stroke: 'var(--chart-1)', border: 'var(--border)', muted: 'var(--muted-bg)' };

/* Tiny inline illustrations, decorative only (aria-hidden by the caller). */
function Visual({ id }: { id: string }): ReactNode {
  const common = { viewBox: '0 0 120 64', className: 'wf-visual', fill: 'none' } as const;
  switch (id) {
    case 'protocol':
      return (
        <svg {...common}>
          <rect x="6" y="10" width="108" height="8" rx="4" fill={T.muted} />
          <rect x="30" y="10" width="52" height="8" rx="4" fill="var(--chart-1)" opacity="0.4" />
          <circle cx="30" cy="14" r="6" fill="var(--card)" stroke={T.stroke} strokeWidth="2" />
          <circle cx="82" cy="14" r="6" fill="var(--card)" stroke={T.stroke} strokeWidth="2" />
          <rect x="6" y="34" width="108" height="8" rx="4" fill={T.muted} />
          <rect x="10" y="34" width="34" height="8" rx="4" fill="var(--chart-2)" opacity="0.45" />
          <rect x="6" y="52" width="40" height="6" rx="3" fill={T.border} />
        </svg>
      );
    case 'setup':
      return (
        <svg {...common}>
          <rect
            x="22"
            y="6"
            width="76"
            height="52"
            rx="6"
            stroke={T.stroke}
            strokeWidth="2"
            strokeDasharray="5 4"
          />
          <circle cx="50" cy="18" r="4" fill={T.stroke} />
          <path
            d="M50 22 L56 38 L82 42"
            stroke={T.stroke}
            strokeWidth="3"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <circle cx="56" cy="38" r="4" fill={T.stroke} />
          <circle cx="82" cy="42" r="4" fill={T.stroke} />
        </svg>
      );
    case 'record':
      return (
        <svg {...common}>
          <rect x="14" y="8" width="92" height="48" rx="8" stroke={T.border} strokeWidth="2" />
          <circle className="wf-rec" cx="30" cy="20" r="5" fill="var(--danger)" />
          <path
            d="M30 46 C45 20 60 52 76 30 S96 40 100 32"
            stroke={T.stroke}
            strokeWidth="3"
            strokeLinecap="round"
          />
        </svg>
      );
    case 'angle':
      return (
        <svg {...common}>
          <path d="M26 10 L52 36 L100 44" stroke={T.border} strokeWidth="2" />
          <circle cx="26" cy="10" r="4" fill={T.stroke} />
          <circle cx="52" cy="36" r="5" fill={T.stroke} />
          <circle cx="100" cy="44" r="4" fill={T.stroke} />
          <path
            d="M44 28 A12 12 0 0 1 64 38"
            stroke="var(--chart-2)"
            strokeWidth="2.5"
            strokeLinecap="round"
          />
        </svg>
      );
    case 'quality':
      return (
        <svg {...common}>
          <path
            d="M6 40 C20 14 34 14 46 30"
            stroke={T.stroke}
            strokeWidth="3"
            strokeLinecap="round"
          />
          <path
            d="M46 30 H70"
            stroke={T.border}
            strokeWidth="3"
            strokeLinecap="round"
            strokeDasharray="2 6"
          />
          <path
            d="M70 30 C84 50 100 50 114 22"
            stroke={T.stroke}
            strokeWidth="3"
            strokeLinecap="round"
          />
          <rect
            x="47"
            y="8"
            width="22"
            height="48"
            rx="4"
            fill="var(--warning-soft)"
            opacity="0.7"
          />
        </svg>
      );
    case 'result':
      return (
        <svg {...common}>
          {[26, 40, 22, 46, 34].map((h, i) => (
            <rect
              key={i}
              x={10 + i * 22}
              y={58 - h}
              width="14"
              height={h}
              rx="3"
              fill={T.stroke}
              opacity={0.55 + i * 0.08}
            />
          ))}
        </svg>
      );
    case 'replay':
      return (
        <svg {...common}>
          <path
            d="M30 8 L30 34 L58 46"
            stroke="var(--chart-1)"
            strokeWidth="6"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path
            d="M70 8 L70 34 L96 40"
            stroke="var(--chart-2)"
            strokeWidth="6"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      );
    default:
      return (
        <svg {...common}>
          <rect x="10" y="8" width="100" height="10" rx="3" fill={T.muted} />
          <rect x="10" y="26" width="100" height="10" rx="3" fill={T.muted} />
          <rect x="10" y="44" width="100" height="10" rx="3" fill={T.muted} />
          <circle cx="24" cy="13" r="3" fill={T.stroke} />
          <circle cx="24" cy="31" r="3" fill={T.stroke} />
          <circle cx="24" cy="49" r="3" fill={T.stroke} />
        </svg>
      );
  }
}

/** Animated, step-by-step workflow. The step nearest the middle of the screen
 * is highlighted as you scroll; hovering or focusing a step highlights it too. */
export function Workflow() {
  const [active, setActive] = useState(0);
  const itemRefs = useRef<(HTMLLIElement | null)[]>([]);

  useEffect(() => {
    if (typeof IntersectionObserver === 'undefined') return undefined;
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            const index = itemRefs.current.indexOf(entry.target as HTMLLIElement);
            if (index >= 0) setActive(index);
          }
        }
      },
      // A thin band across the middle of the viewport.
      { rootMargin: '-45% 0px -45% 0px', threshold: 0 },
    );
    itemRefs.current.forEach((node) => node && observer.observe(node));
    return () => observer.disconnect();
  }, []);

  const progress = STEPS.length > 1 ? active / (STEPS.length - 1) : 0;

  return (
    <ol
      className="wf"
      style={{ '--wf-fill': String(progress) } as CSSProperties}
      aria-label="Workflow of the prototype, eight steps"
    >
      {STEPS.map((step, index) => (
        <li
          key={step.id}
          ref={(node) => {
            itemRefs.current[index] = node;
          }}
          className="wf-step"
          data-active={index === active}
          data-done={index < active}
          onMouseEnter={() => setActive(index)}
          onFocus={() => setActive(index)}
          tabIndex={0}
        >
          <span className="wf-node" aria-hidden="true">
            <step.icon className="size-4" />
          </span>
          <div className="wf-body">
            <p className="wf-no">Step {String(index + 1).padStart(2, '0')}</p>
            <h3 className="wf-title">{step.title}</h3>
            <p className="wf-text">{step.text}</p>
          </div>
          <div className="wf-art" aria-hidden="true">
            <Visual id={step.id} />
          </div>
        </li>
      ))}
    </ol>
  );
}
