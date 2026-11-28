import type { SessionRecord, SessionSummary, SummaryComparison } from '../../types';

/**
 * Pure helpers for the session-to-session measurement comparison.
 *
 * Deliberately absent: any difference, percentage, rate, arrow or "better /
 * worse" label. The follow-up scope (docs/post_discharge_follow_up.md) says the
 * record reports each recorded value as a value and leaves interpretation to
 * the physiotherapist. The previous session is whatever the backend selected;
 * the client never chooses one.
 */

export const NOT_RECORDED = 'Not recorded';

export interface ComparisonRow {
  id: string;
  /** Measure name, always spelled out beside its values. */
  measure: string;
  current: string;
  previous: string;
  /** What the measure is and its limits. */
  context: string;
}

export type ComparisonView =
  /** No earlier comparable session: show the current session only. */
  | { kind: 'none' }
  /** The response described a different protocol or version; refuse to compare. */
  | { kind: 'incomparable'; reason: string }
  | {
      kind: 'ready';
      previousSessionId: string;
      previousStartedAt: string;
      previousFlags: string[];
      rows: ComparisonRow[];
    };

type Metrics = Partial<SessionSummary['metrics']>;

function finite(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

/** One decimal at most, matching the rounding the API contract applies to angles. */
function oneDecimal(value: number): string {
  return String(Math.round(value * 10) / 10);
}

function repetitions(metrics: Metrics): string {
  const done = finite(metrics.completed_reps);
  const target = finite(metrics.target_reps);
  if (done === undefined) return NOT_RECORDED;
  return target === undefined ? `${done} (target not recorded)` : `${done} of ${target}`;
}

function angleRange(metrics: Metrics): string {
  const low = finite(metrics.projected_knee_angle_min_deg);
  const high = finite(metrics.projected_knee_angle_max_deg);
  if (low === undefined || high === undefined) return NOT_RECORDED;
  return `${oneDecimal(low)} to ${oneDecimal(high)} degrees`;
}

function usableFrames(metrics: Metrics): string {
  const pct = finite(metrics.usable_frame_pct);
  return pct === undefined ? NOT_RECORDED : `${oneDecimal(pct)}%`;
}

function flags(list: string[] | undefined): string {
  return list && list.length > 0 ? list.join(', ') : 'No quality flags recorded';
}

type CurrentSession = Pick<
  SessionSummary,
  'protocol_id' | 'protocol_version' | 'metrics' | 'quality_flags'
>;

/**
 * Pair the current session with the comparison the backend returned.
 * `comparison` is `null`/`undefined` when nothing comparable exists, including
 * for summaries cached before the field was added.
 */
export function buildComparison(
  current: CurrentSession,
  comparison: SummaryComparison | null | undefined,
): ComparisonView {
  if (!comparison) return { kind: 'none' };

  // Defence in depth: the backend already guarantees this. If a response ever
  // says otherwise, show nothing rather than a comparison across protocols.
  if (
    comparison.protocol_id !== current.protocol_id ||
    comparison.protocol_version !== current.protocol_version
  ) {
    return {
      kind: 'incomparable',
      reason:
        'The earlier session used a different protocol or protocol version, so its measurements are not shown beside this one.',
    };
  }

  const before = comparison.metrics ?? {};
  const now = current.metrics ?? {};
  return {
    kind: 'ready',
    previousSessionId: comparison.previous_session_id,
    previousStartedAt: comparison.previous_started_at,
    previousFlags: comparison.quality_flags ?? [],
    rows: [
      {
        id: 'repetitions',
        measure: 'Completed repetitions / configured target',
        current: repetitions(now),
        previous: repetitions(before),
        context: 'Counted by the session movement logic',
      },
      {
        id: 'angle-range',
        measure: 'Projected knee-angle range',
        current: angleRange(now),
        previous: angleRange(before),
        context: 'Rounded 2D estimate from one camera view, not a clinical measurement',
      },
      {
        id: 'usable-frames',
        measure: 'Usable sampled frames',
        current: usableFrames(now),
        previous: usableFrames(before),
        context: 'Share of frames that passed the configured quality checks',
      },
      {
        id: 'quality-flags',
        measure: 'Recording quality flags',
        current: flags(current.quality_flags),
        previous: flags(comparison.quality_flags),
        context: 'Limits of each recording; read before comparing the values above',
      },
    ],
  };
}

/** The most recent completed session, decided only from dates the API supplied. */
export function latestCompleted(sessions: SessionRecord[]): SessionRecord | undefined {
  const dated = sessions.filter(
    (s) => s.status === 'completed' && s.started_at && !Number.isNaN(Date.parse(s.started_at)),
  );
  if (dated.length === 0) return undefined;
  return dated.reduce((a, b) => (Date.parse(b.started_at!) > Date.parse(a.started_at!) ? b : a));
}
