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
  ChartNoAxesCombined,
  ClipboardList,
  HeartPulse,
  Info,
  LockKeyhole,
  ShieldAlert,
  ShieldCheck,
  SlidersHorizontal,
  Stethoscope,
  type IconComponent,
} from '@/components/icon';
import { Button } from '@/components/base';
import { DifferenceGraphic } from './DifferenceGraphic';
import { HeroTrace } from './HeroTrace';
import { ComparisonStrip, RangeCard, RepsCard, UsableCard, WygCard } from './WhatYouGet';
import { Workflow } from './Workflow';
import '@/styles/landing.css';

const ReplayAvatar = lazy(() => import('@/features/movement-replay/ReplayAvatar'));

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

interface Difference extends Panel {
  id: string;
}

const differences: Difference[] = [
  {
    id: 'numbers',
    title: 'Numbers, not verdicts',
    description:
      'It shows measurements and their limits. It never diagnoses, predicts, claims recovery or advises treatment.',
    icon: ChartNoAxesCombined,
  },
  {
    id: 'gaps',
    title: 'Honest about gaps',
    description:
      'Missing or low-confidence frames appear as labelled gaps, never filled in. Simulated data is always badged.',
    icon: ShieldCheck,
  },
  {
    id: 'clinician',
    title: 'The clinician stays in control',
    description:
      'Thresholds are clinician-supplied and versioned. Saving creates a new version, and nothing changes a care plan automatically.',
    icon: SlidersHorizontal,
  },
  {
    id: 'privacy',
    title: 'Privacy first',
    description: 'Raw video is not stored by default. The record keeps measurements, not footage.',
    icon: LockKeyhole,
  },
  {
    id: 'pipeline',
    title: 'A transparent pipeline',
    description:
      'Every value is shown with its source, model version and quality flags, so you can see where a number came from.',
    icon: ClipboardList,
  },
  {
    id: 'same-version',
    title: 'Like-for-like comparison',
    description:
      'Sessions are compared only on the same protocol version, matched by recorded timestamp, never by position.',
    icon: Activity,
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

function DiffCard({ item }: { item: Difference }) {
  return (
    <div className="landing-glass diff-card">
      <DifferenceGraphic id={item.id} />
      <h3 className="landing-glass-title mt-3">{item.title}</h3>
      <p className="mt-1.5 text-sm leading-relaxed text-[var(--muted-foreground)]">
        {item.description}
      </p>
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
function ReplayPoster() {
  return (
    <svg
      className="landing-poster"
      viewBox="0 0 240 160"
      role="img"
      aria-label="Static schematic preview of the replay figure, simulated"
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
function LazyReplay() {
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
    <div ref={ref} className="landing-replay-frame relative">
      {live ? (
        <Suspense fallback={null}>
          <ReplayAvatar angle={84} variant="primary" onReady={onReady} />
        </Suspense>
      ) : null}
      {/* The poster stays until the 3D view has rendered (or fallen back), so
          the box never goes blank. Once live, the avatar carries the label. */}
      {ready ? null : (
        <div className="absolute inset-0" aria-hidden={live || undefined}>
          <ReplayPoster />
        </div>
      )}
    </div>
  );
}

const NAV_SECTIONS = [
  { id: 'how-it-works', label: 'How it works' },
  { id: 'what-you-get', label: 'What you get' },
  { id: 'different', label: 'Why it is different' },
  { id: 'safety', label: 'Safety' },
] as const;

/** Glass header state on scroll, and which section is currently in view. */
function useLandingNav() {
  const [scrolled, setScrolled] = useState(false);
  const [activeId, setActiveId] = useState<string | null>(null);

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 8);
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  useEffect(() => {
    if (typeof IntersectionObserver === 'undefined') return undefined;
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) setActiveId(entry.target.id);
        }
      },
      { rootMargin: '-40% 0px -55% 0px', threshold: 0 },
    );
    NAV_SECTIONS.forEach(({ id }) => {
      const node = document.getElementById(id);
      if (node) observer.observe(node);
    });
    return () => observer.disconnect();
  }, []);

  return { scrolled, activeId };
}

export function LandingPage() {
  const { scrolled, activeId } = useLandingNav();
  return (
    <div className="landing-root">
      <header className="landing-header" data-scrolled={scrolled}>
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
          <div className="ml-2 hidden items-center gap-1 text-sm font-medium md:flex">
            {NAV_SECTIONS.map(({ id, label }) => (
              <a
                key={id}
                href={`#${id}`}
                className="landing-nav-link"
                aria-current={activeId === id ? 'location' : undefined}
              >
                {label}
              </a>
            ))}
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
                <HeroTrace />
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
                  Illustrative demo data, generated for this page. Not a recording, not a clinical
                  threshold and not real inference.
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
              <SectionHeading
                kicker="How it works"
                title="From prescribed exercise to reviewed record"
              >
                <p className={standfirst}>
                  The prototype&rsquo;s actual flow, in order. Nothing in the loop decides anything
                  on the clinician&rsquo;s behalf.
                </p>
              </SectionHeading>
            </Reveal>
            <div className="mt-8 sm:mt-10">
              <Workflow />
            </div>
          </div>
        </section>

        <section id="what-you-get" className="landing-section landing-band">
          <div className="mx-auto max-w-6xl px-4 py-14 sm:px-6 sm:py-20">
            <Reveal>
              <SectionHeading
                kicker="What you get"
                title="Measurements you can read at a glance"
                badge={<SimulatedBadge source="simulated" />}
              >
                <p className={standfirst}>
                  Every figure on this page is a simulated illustration, not a recording. They show
                  the kinds of views the prototype produces.
                </p>
              </SectionHeading>
            </Reveal>
            {/* minmax(0,1fr): SVG and WebGL children must not widen the track. */}
            <Reveal className="mt-8 sm:mt-10">
              <div className="grid grid-cols-[minmax(0,1fr)] gap-5 md:grid-cols-2 lg:grid-cols-4">
                <RepsCard />
                <UsableCard />
                <RangeCard />
                <WygCard
                  icon={Box}
                  title="Movement Replay"
                  meta="Measured movement replay"
                  note="A schematic replay of the recorded angle, set beside an earlier session. Interactive when WebGL is available, with a labelled 2D fallback."
                >
                  <LazyReplay />
                  <ComparisonStrip />
                </WygCard>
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
              <div className="motion-stagger grid grid-cols-[minmax(0,1fr)] gap-5 sm:grid-cols-2 lg:grid-cols-3">
                {differences.map((item) => (
                  <DiffCard key={item.id} item={item} />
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
              <a href="#what-you-get" className="inline-flex min-h-11 items-center">
                What you get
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
