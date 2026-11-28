import { Suspense, lazy, useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { ThemePicker } from '@/components/layout/ThemePicker';
import { Reveal } from '@/components/Reveal';
import { SimulatedBadge } from '@/components/SimulatedBadge';
import { StatusPill } from '@/components/StatusPill';
import {
  Activity,
  ArrowRight,
  Box,
  Camera,
  ChartNoAxesCombined,
  ClipboardList,
  HeartPulse,
  Info,
  LockKeyhole,
  ShieldAlert,
  ShieldCheck,
  SlidersHorizontal,
  Stethoscope,
  Video,
  type IconComponent,
} from '@/components/icon';
import { Button } from '@/components/base';
import '@/styles/landing.css';

const TwinAvatar = lazy(() => import('@/features/recovery-twin/TwinAvatar'));

interface Panel {
  title: string;
  /** Short label that sits under the title, the way a chart section is filed. */
  meta?: string;
  description: string;
  icon: IconComponent;
}

const audiences: Panel[] = [
  {
    title: 'For patients',
    description:
      'See the protocol, review the stop instructions and understand which measurements were recorded — without a diagnosis or treatment recommendation.',
    icon: Activity,
  },
  {
    title: 'For physiotherapists',
    description:
      'Review repetitions, projected angle ranges and data-quality flags alongside the protocol version the patient followed.',
    icon: Stethoscope,
  },
];

const steps: Panel[] = [
  {
    title: 'Clinician sets a protocol',
    meta: 'Step 01',
    description:
      'A physiotherapist configures the exercise, target range and stop instructions for the individual patient.',
    icon: ClipboardList,
  },
  {
    title: 'Patient completes a guided session',
    meta: 'Step 02',
    description:
      'With consent, a single camera samples frames while setup checks and plain-language guidance keep the session focused.',
    icon: Video,
  },
  {
    title: 'Clinician reviews recorded metrics',
    meta: 'Step 03',
    description:
      'Repetitions, projected angles and measurement-quality flags are saved together for review at the next visit.',
    icon: ChartNoAxesCombined,
  },
];

const differences: Panel[] = [
  {
    title: 'Measurement, not a chat',
    description:
      'The app records repetitions, projected angle estimates and quality flags. It is not an open-ended health assistant.',
    icon: ChartNoAxesCombined,
  },
  {
    title: 'The clinician stays in control',
    description:
      'A physiotherapist configures the protocol and interprets the record. RehabLoop never prescribes, decides safety or changes a care plan.',
    icon: ClipboardList,
  },
  {
    title: 'Configured counting, not guesses',
    description:
      'Repetitions come from a state machine with clinician-set ranges and confidence gates, not from a generative model.',
    icon: SlidersHorizontal,
  },
  {
    title: 'Honest about uncertainty',
    description:
      'Angles are labelled projected 2D estimates, fixture data is labelled SIMULATED, and raw video is not stored by default.',
    icon: ShieldCheck,
  },
];

/** Frosted glass panel head: icon chip, title block and optional trailing slot. */
function PanelHead({
  icon: Icon,
  title,
  meta,
  as: Heading = 'h3',
  titleId,
  trailing,
  wrap,
}: {
  icon: IconComponent;
  title: string;
  meta?: string;
  as?: 'h3' | 'p';
  titleId?: string;
  trailing?: ReactNode;
  wrap?: boolean;
}) {
  return (
    <div className={wrap ? 'landing-head flex-wrap' : 'landing-head'}>
      <span className="landing-chip" aria-hidden="true">
        <Icon className="size-5" />
      </span>
      <div className="min-w-0">
        <Heading id={titleId} className="landing-glass-title">
          {title}
        </Heading>
        {meta ? <p className="landing-glass-meta">{meta}</p> : null}
      </div>
      {trailing}
    </div>
  );
}

function PanelCard({ panel }: { panel: Panel }) {
  return (
    <div className="landing-glass">
      <PanelHead icon={panel.icon} title={panel.title} meta={panel.meta} />
      <p className="text-sm leading-relaxed text-[var(--muted-foreground)]">{panel.description}</p>
    </div>
  );
}

/** Consistent section header: kicker, h2, and an optional standfirst. */
function SectionHeading({
  kicker,
  title,
  children,
  badge,
}: {
  kicker: string;
  title: string;
  children?: ReactNode;
  badge?: ReactNode;
}) {
  return (
    <>
      <p className="landing-kicker">{kicker}</p>
      <div className="flex flex-wrap items-center gap-3">
        <h2 className="landing-h2 text-3xl sm:text-4xl">{title}</h2>
        {badge}
      </div>
      {children}
    </>
  );
}

const standfirst = 'mt-3 max-w-[64ch] text-base leading-relaxed text-[var(--muted-foreground)]';

/** Static schematic poster: painted instantly, replaced by the live canvas in view. */
function TwinPoster() {
  return (
    <svg
      className="landing-poster"
      viewBox="0 0 240 160"
      role="img"
      aria-label="Static schematic preview of the twin, simulated"
      preserveAspectRatio="xMidYMid slice"
    >
      <ellipse cx="120" cy="140" rx="64" ry="7" fill="var(--chart-paper)" />
      <g
        fill="none"
        stroke="var(--chart-1)"
        strokeWidth="9"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <path d="M112 34 L112 78 L150 106 L150 134" />
        <path d="M112 78 L84 112" opacity="0.55" />
      </g>
      <circle cx="112" cy="20" r="11" fill="var(--chart-1)" />
    </svg>
  );
}

/** Keeps the 3D chunk out of first paint: the canvas mounts only once in view. */
function LazyTwin() {
  const ref = useRef<HTMLDivElement>(null);
  const [live, setLive] = useState(false);
  const [ready, setReady] = useState(false);
  const onReady = useCallback(() => setReady(true), []);

  useEffect(() => {
    const node = ref.current;
    if (!node || !('IntersectionObserver' in window)) {
      setLive(true);
      return undefined;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting) {
          setLive(true);
          observer.disconnect();
        }
      },
      { rootMargin: '200px' },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  return (
    <div ref={ref} className="landing-twin-frame relative">
      {live ? (
        <Suspense fallback={null}>
          <TwinAvatar angle={84} variant="primary" onReady={onReady} />
        </Suspense>
      ) : null}
      {/* The poster stays until the 3D view has rendered (or fallen back), so
          the box never goes blank. Once live, the avatar carries the label. */}
      {ready ? null : (
        <div className="absolute inset-0" aria-hidden={live || undefined}>
          <TwinPoster />
        </div>
      )}
    </div>
  );
}

export function LandingPage() {
  return (
    <div className="landing-root">
      <header className="landing-header">
        <nav
          aria-label="Public navigation"
          className="mx-auto flex h-16 max-w-6xl items-center gap-2 px-4 sm:gap-4 sm:px-6"
        >
          <Link to="/" className="flex shrink-0 items-center gap-2.5" aria-label="RehabLoop home">
            <span className="landing-mark" aria-hidden="true">
              <HeartPulse className="size-[18px]" />
            </span>
            <span
              className="font-display hidden text-base font-extrabold tracking-tight text-[var(--foreground)] sm:inline"
              aria-hidden="true"
            >
              RehabLoop
            </span>
          </Link>
          <div className="ml-2 hidden items-center gap-1 text-sm font-medium sm:flex">
            <a href="#how-it-works" className="landing-nav-link">
              How it works
            </a>
            <a href="#safety" className="landing-nav-link">
              Safety
            </a>
          </div>
          <div className="ml-auto flex shrink-0 items-center gap-2">
            <ThemePicker />
            <Button variant="ghost" size="sm" asChild>
              <Link to="/sign-in">Sign in</Link>
            </Button>
            <Button size="sm" asChild>
              <Link to="/sign-up">
                Get started <ArrowRight className="hidden sm:block" aria-hidden="true" />
              </Link>
            </Button>
          </div>
        </nav>
      </header>

      <main>
        <section>
          <div className="mx-auto grid max-w-6xl grid-cols-[minmax(0,1fr)] items-center gap-12 px-4 py-14 sm:px-6 sm:py-20 lg:grid-cols-[minmax(0,6fr)_minmax(0,5fr)] lg:gap-14 lg:py-28">
            <Reveal>
              <p className="landing-kicker">Movement intelligence between appointments</p>
              <h1 className="landing-display mb-5 text-[2.35rem] sm:text-[3.4rem] lg:text-[4.1rem]">
                See how a prescribed movement was{' '}
                <span className="landing-gradient-text">performed.</span>
              </h1>
              <p className="max-w-[56ch] text-base leading-relaxed text-[var(--muted-foreground)] sm:text-lg">
                RehabLoop helps a physiotherapist review clinician-prescribed exercise sessions
                between visits. One camera, projected 2D estimates and recorded measurements — not a
                diagnosis and not medical advice.
              </p>
              <div className="button-row">
                <Button size="lg" asChild>
                  <Link to="/sign-up">
                    Get started <ArrowRight aria-hidden="true" />
                  </Link>
                </Button>
                <Button size="lg" variant="outline" asChild>
                  <a href="#how-it-works">See how it works</a>
                </Button>
              </div>
              <p className="meta flex items-start gap-2">
                <Info className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
                <span>
                  Prototype, not a medical device. No account is created in this demo build.
                </span>
              </p>
            </Reveal>

            {/* Headings are deliberately <p> here: the only h1 is the one above. */}
            <Reveal delay={80}>
              <div
                role="group"
                aria-label="Illustrative session measurement preview"
                className="landing-glass landing-hero-card lg:ml-auto lg:max-w-[30rem]"
              >
                <div className="landing-head flex-wrap">
                  <span className="landing-chip" aria-hidden="true">
                    <Activity className="size-5" />
                  </span>
                  <div className="min-w-0">
                    <p className="landing-glass-title">Projected knee angle estimate</p>
                    <p className="landing-glass-meta">Session preview</p>
                  </div>
                  <SimulatedBadge source="simulated" />
                </div>
                <p className="font-display text-4xl font-extrabold tracking-tight tabular-nums sm:text-5xl">
                  72° – 118°
                </p>
                <svg
                  viewBox="0 0 420 150"
                  className="mt-3 w-full"
                  role="img"
                  aria-label="Illustrative projected angle trace over time"
                >
                  <path d="M0 120 H420" stroke="var(--border)" strokeWidth="1" />
                  <path
                    d="M0 110 C35 110 40 40 75 40 S115 110 150 110 S190 35 225 40 S270 110 305 110 S350 45 385 45 S410 105 420 105"
                    fill="none"
                    stroke="var(--chart-1)"
                    strokeWidth="3"
                    strokeLinecap="round"
                  />
                  <circle className="hero-pulse" cx="225" cy="40" r="6" fill="var(--chart-1)" />
                </svg>
                <dl className="vitals-strip mt-4">
                  <div>
                    <dt className="vitals-label">Repetitions</dt>
                    <dd className="vitals-value">6 / 8</dd>
                  </div>
                  <div>
                    <dt className="vitals-label">Usable frames</dt>
                    <dd className="vitals-value">89%</dd>
                  </div>
                  <div>
                    <dt className="vitals-label">Estimate</dt>
                    <dd className="vitals-value">2D projected</dd>
                  </div>
                </dl>
                <p className="meta">
                  Illustrative values, not clinical thresholds or real inference.
                </p>
              </div>
            </Reveal>
          </div>
        </section>

        <section id="problem" className="landing-section landing-band">
          <div className="mx-auto max-w-6xl px-4 py-14 sm:px-6 sm:py-20">
            <Reveal>
              <SectionHeading kicker="The gap" title="Visibility between appointments">
                <p className={standfirst}>
                  Outside the clinic, a physiotherapist may have little objective information about
                  how a prescribed exercise was performed. Patients may be unsure whether they
                  followed the intended movement pattern. RehabLoop records structured, reviewable
                  measurements for the clinician to interpret.
                </p>
              </SectionHeading>
            </Reveal>
            <Reveal className="mt-8 sm:mt-10">
              <div className="motion-stagger grid grid-cols-[minmax(0,1fr)] gap-5 md:grid-cols-2">
                {audiences.map((panel) => (
                  <PanelCard key={panel.title} panel={panel} />
                ))}
              </div>
            </Reveal>
          </div>
        </section>

        <section id="how-it-works" className="landing-section">
          <div className="mx-auto max-w-6xl px-4 py-14 sm:px-6 sm:py-20">
            <Reveal>
              <SectionHeading kicker="How it works" title="Three clear steps">
                <p className={standfirst}>
                  One prescribed exercise, one recorded session, one review. Nothing in the loop
                  decides anything on the clinician&rsquo;s behalf.
                </p>
              </SectionHeading>
            </Reveal>
            <Reveal className="mt-8 sm:mt-10">
              <ol className="motion-stagger grid grid-cols-[minmax(0,1fr)] gap-5 md:grid-cols-3">
                {steps.map((step, index) => (
                  <li key={step.title} className="landing-glass">
                    <div className="mb-4 flex items-center justify-between">
                      <span className="landing-chip" aria-hidden="true">
                        <step.icon className="size-5" />
                      </span>
                      <span className="landing-step-no" aria-hidden="true">
                        {String(index + 1).padStart(2, '0')}
                      </span>
                    </div>
                    <h3 className="landing-glass-title">{step.title}</h3>
                    <p className="landing-glass-meta mb-3">{step.meta}</p>
                    <p className="text-sm leading-relaxed text-[var(--muted-foreground)]">
                      {step.description}
                    </p>
                  </li>
                ))}
              </ol>
            </Reveal>
          </div>
        </section>

        <section className="landing-section landing-band">
          <div className="mx-auto max-w-6xl px-4 py-14 sm:px-6 sm:py-20">
            <Reveal>
              <SectionHeading
                kicker="Interface previews"
                title="Purpose-built views"
                badge={<SimulatedBadge source="simulated" />}
              >
                <p className={standfirst}>
                  Each view explains one part of the journey. All figures below are simulated
                  illustrations.
                </p>
              </SectionHeading>
            </Reveal>
            {/* minmax(0,1fr): SVG and WebGL children must not widen the track. */}
            <Reveal className="mt-8 sm:mt-10">
              <div className="motion-stagger grid grid-cols-[minmax(0,1fr)] gap-5 lg:grid-cols-3">
                <div className="landing-glass">
                  <PanelHead icon={Camera} title="Guided camera setup" meta="Patient session" />
                  <svg
                    viewBox="0 0 240 140"
                    className="h-[160px] w-full rounded-2xl bg-[var(--camera-surface)]"
                    role="img"
                    aria-label="Illustrative camera framing preview with hip, knee and ankle points"
                  >
                    <circle cx="95" cy="45" r="8" fill="var(--camera-point)" />
                    <line
                      x1="95"
                      y1="53"
                      x2="105"
                      y2="90"
                      stroke="var(--camera-point)"
                      strokeWidth="4"
                    />
                    <circle cx="105" cy="90" r="7" fill="var(--camera-point)" />
                    <line
                      x1="105"
                      y1="90"
                      x2="160"
                      y2="95"
                      stroke="var(--camera-point)"
                      strokeWidth="4"
                    />
                    <circle cx="160" cy="95" r="7" fill="var(--camera-point)" />
                    <text x="12" y="130" fill="var(--camera-text)" fontSize="10">
                      side view · full leg visible
                    </text>
                  </svg>
                  <p className="mt-4 text-sm leading-relaxed text-[var(--muted-foreground)]">
                    Framing checklist and live quality status before measurement begins.
                  </p>
                </div>

                <div className="landing-glass">
                  <PanelHead
                    icon={ChartNoAxesCombined}
                    title="Session history"
                    meta="Clinician review"
                  />
                  <div
                    className="flex h-[160px] items-end gap-3 rounded-2xl border border-[var(--glass-border)] bg-[var(--muted-bg)] p-4"
                    role="img"
                    aria-label="Illustrative bar preview of repetitions across three sessions"
                  >
                    {[6, 8, 5].map((value, index) => (
                      <div key={index} className="flex min-w-0 flex-1 flex-col items-center gap-1">
                        <div
                          className="w-full rounded-t-lg bg-[var(--chart-1)]"
                          style={{ height: `${value * 10}px` }}
                        />
                        <span className="text-[11px] tabular-nums text-[var(--muted-foreground)]">
                          {value} reps
                        </span>
                      </div>
                    ))}
                  </div>
                  <p className="mt-4 text-sm leading-relaxed text-[var(--muted-foreground)]">
                    Comparable sessions with quality flags and protocol versions.
                  </p>
                </div>

                <div className="landing-glass">
                  <PanelHead icon={Box} title="Measured movement replay" meta="Recovery Twin" />
                  <LazyTwin />
                  <p className="mt-4 text-sm leading-relaxed text-[var(--muted-foreground)]">
                    A schematic replay of the projected angle trace. Interactive when WebGL is
                    available, with a labelled 2D fallback otherwise.
                  </p>
                </div>
              </div>
            </Reveal>
          </div>
        </section>

        <section id="different" className="landing-section">
          <div className="mx-auto max-w-6xl px-4 py-14 sm:px-6 sm:py-20">
            <Reveal>
              <SectionHeading kicker="Why it is different" title="Designed as evidence, not advice">
                <p className={standfirst}>
                  These are deliberate design choices for a prototype — not a claim of clinical
                  superiority over other tools.
                </p>
              </SectionHeading>
            </Reveal>
            <Reveal className="mt-8 sm:mt-10">
              <div className="motion-stagger grid grid-cols-[minmax(0,1fr)] gap-5 sm:grid-cols-2">
                {differences.map((panel) => (
                  <PanelCard key={panel.title} panel={panel} />
                ))}
              </div>
            </Reveal>
          </div>
        </section>

        {/* A notice, not a feature: spelled-out status beside it so the level
            never rests on colour. */}
        <section id="safety" className="landing-section landing-band">
          <div className="mx-auto max-w-6xl px-4 py-14 sm:px-6 sm:py-20">
            <Reveal>
              <SectionHeading kicker="Safety and privacy" title="Clear boundaries" />
            </Reveal>
            <Reveal className="mt-8 sm:mt-10">
              <div
                role="note"
                aria-labelledby="safety-notice-title"
                className="landing-glass border-l-4 border-l-[var(--triage-caution)]"
              >
                <PanelHead
                  icon={ShieldAlert}
                  as="p"
                  titleId="safety-notice-title"
                  title="Prototype, not a medical device."
                  meta="Scope of this build"
                  wrap
                  trailing={<StatusPill tone="warn">Prototype</StatusPill>}
                />
                <p className="max-w-[78ch] text-sm leading-relaxed text-[var(--muted-foreground)]">
                  RehabLoop does not diagnose, treat, prescribe or give medical advice. It does not
                  decide whether an exercise is safe or change a care plan. All angles are projected
                  2D estimates from one camera view, not validated anatomical measurements. Raw
                  video is not stored by default. A clinician sets the protocol and interprets the
                  results.
                </p>
                <p className="meta flex items-start gap-2">
                  <LockKeyhole className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
                  <span>
                    Fixture and demo data are always labelled simulated, never presented as real
                    inference.
                  </span>
                </p>
              </div>
            </Reveal>
          </div>
        </section>

        <section>
          <div className="mx-auto max-w-6xl px-4 py-14 sm:px-6 sm:py-20">
            <Reveal>
              <div className="landing-cta-panel flex flex-col gap-6 md:flex-row md:items-center md:justify-between">
                <div className="min-w-0 max-w-[48ch]">
                  <h2 className="landing-h2 text-2xl sm:text-3xl">Ready to explore?</h2>
                  <p className="mt-2 text-sm text-[var(--muted-foreground)]">
                    Use demo access, or sign in if a Supabase project is configured.
                  </p>
                </div>
                <div className="button-row md:shrink-0">
                  <Button size="lg" asChild>
                    <Link to="/sign-up">
                      Get started <ArrowRight aria-hidden="true" />
                    </Link>
                  </Button>
                  <Button size="lg" variant="outline" asChild>
                    <Link to="/sign-in">Sign in</Link>
                  </Button>
                </div>
              </div>
            </Reveal>
          </div>
        </section>
      </main>

      <footer className="landing-footer">
        <div className="mx-auto max-w-6xl px-4 py-10 sm:px-6">
          <div className="flex flex-col gap-6 sm:flex-row sm:items-start sm:justify-between">
            <div className="min-w-0 max-w-[62ch]">
              <p className="font-display flex items-center gap-2 font-bold text-[var(--foreground)]">
                <HeartPulse className="size-4 shrink-0 text-[var(--primary)]" aria-hidden="true" />
                RehabLoop · prototype
              </p>
              <p className="meta">
                Not a medical device. Projected 2D estimates only. Raw video is not stored by
                default. A clinician owns the protocol and interprets the results.
              </p>
            </div>
            <nav
              aria-label="Footer navigation"
              className="flex flex-wrap items-center gap-x-6 text-sm font-medium sm:shrink-0"
            >
              <a href="#how-it-works" className="inline-flex min-h-11 items-center">
                How it works
              </a>
              <a href="#safety" className="inline-flex min-h-11 items-center">
                Safety
              </a>
              <Link to="/sign-in" className="inline-flex min-h-11 items-center">
                Sign in
              </Link>
            </nav>
          </div>
        </div>
      </footer>
    </div>
  );
}
