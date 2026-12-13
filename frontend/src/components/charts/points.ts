import { formatSessionDate } from '@/lib/format';
import type { SessionRecord, SessionStatus } from '@/types';

/**
 * Shared data shape for every session-metrics chart.
 *
 * All charts plot the same points in the same order with the same x-axis key,
 * so a Recharts `syncId` lines their crosshairs up session by session.
 */

/** Pass as `syncId` on every session-metrics chart so hovering one highlights all. */
export const SESSION_SYNC_ID = 'rehabloop-session-metrics';

/** Clinician-configured targets, from the protocol. Absent values draw nothing. */
export interface ChartTarget {
  reps?: number;
  angleMin?: number;
  angleMax?: number;
}

export interface SessionPoint {
  /** Stable React key and record id. */
  id: string;
  /** X-axis label: the ISO date when recorded, otherwise "Session n". */
  label: string;
  /** True when `label` is a real recorded date. */
  dated: boolean;
  status: SessionStatus;
  reps: number | null;
  /** Target recorded with the session, if any. */
  target: number | null;
  angleMin: number | null;
  angleMax: number | null;
  /** Measured joint for the chart label; knee is the legacy default. */
  joint?: string;
  /** [min, max] for a floating range bar, or null when either end is missing. */
  angleBand: [number, number] | null;
  usable: number | null;
  /** Quality flags recorded for this session; a non-empty list is drawn as a hollow marker. */
  flags: string[];
  flagged: boolean;
}

const num = (value: number | undefined): number | null =>
  typeof value === 'number' && Number.isFinite(value) ? value : null;

/** One decimal, the precision the API contract uses for angles. */
export const oneDecimal = (value: number): number => Math.round(value * 10) / 10;

/** Row label for tables: the date, or "Session n (date not recorded)" when undated. */
export const sessionRowLabel = (point: SessionPoint): string =>
  point.dated ? point.label : `${point.label} (date not recorded)`;

/** A finite number, or undefined. Empty form inputs and NaN never become a target of 0. */
export const finiteOrUndefined = (value: number | null | undefined): number | undefined =>
  typeof value === 'number' && Number.isFinite(value) ? value : undefined;

/**
 * Oldest first (left to right) when every session is dated. Undated records keep
 * the order the server returned and are labelled "Session 1..n" — a date is
 * never invented to sort them.
 */
export function toSessionPoints(sessions: SessionRecord[]): SessionPoint[] {
  const allDated =
    sessions.length > 0 &&
    sessions.every((s) => s.started_at && !Number.isNaN(Date.parse(s.started_at)));
  const ordered = allDated
    ? [...sessions].sort((a, b) => Date.parse(a.started_at!) - Date.parse(b.started_at!))
    : sessions;

  return ordered.map((s, index) => {
    const angleMin = num(s.projected_knee_angle_min_deg) ?? num(s.projected_angle_min_deg);
    const angleMax = num(s.projected_knee_angle_max_deg) ?? num(s.projected_angle_max_deg);
    return {
      id: s.id,
      label: allDated ? formatSessionDate(s.started_at) : `Session ${index + 1}`,
      dated: allDated,
      status: s.status,
      reps: num(s.completed_reps),
      target: num(s.target_reps),
      angleMin: angleMin === null ? null : oneDecimal(angleMin),
      angleMax: angleMax === null ? null : oneDecimal(angleMax),
      joint: s.measured_joint,
      angleBand:
        angleMin === null || angleMax === null
          ? null
          : [oneDecimal(angleMin), oneDecimal(angleMax)],
      usable: num(s.usable_frame_pct),
      flags: s.quality_flags ?? [],
      flagged: (s.quality_flags ?? []).length > 0,
    };
  });
}
