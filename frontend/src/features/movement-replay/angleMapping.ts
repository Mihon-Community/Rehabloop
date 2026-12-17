import type { AngleSample } from '@/types';

/**
 * Pure geometry, frame-selection and comparison logic for the Movement Replay.
 *
 * It lives outside the R3F component so it can be tested without a WebGL
 * context — the angle-to-pose mapping was previously an inline expression
 * inside the canvas tree, which is why a 90-degree error in it went unnoticed.
 */

/**
 * The knee angle the rig's authored rest pose represents.
 *
 * `twin-rig.glb` places HipJoint, KneeJoint and AnkleJoint at the same height
 * (y = -0.15, all at z = 0), so the loaded pose is a straight leg. The backend
 * reports `projected_knee_angle_deg` as the interior hip-knee-ankle angle —
 * `degrees(acos(...))` in `backend/app/services/movement_engine.py` — where a
 * straight leg is 180 degrees and smaller values mean more flexion. The rep
 * state machine agrees: it treats a rising angle as EXTENDING.
 *
 * So the rest pose is 180 degrees, NOT 90.
 */
export const REST_POSE_ANGLE_DEG = 180;

/** Clinically meaningful bounds of the interior knee angle. */
export const MIN_ANGLE_DEG = 0;
export const MAX_ANGLE_DEG = 180;

/**
 * Hinge rotation, in degrees, for a measured knee angle.
 *
 * Negative rotates the shin down from straight, which is flexion: the rig's
 * hinge is such that a negative world-Z rotation lowers the lower leg. The
 * result is therefore always <= 0 — the schematic can never render the knee
 * extended past straight, which the previous mapping did on every repetition.
 */
export function kneeRotationDeg(angleDeg: number): number {
  const clamped = Math.min(Math.max(angleDeg, MIN_ANGLE_DEG), MAX_ANGLE_DEG);
  return clamped - REST_POSE_ANGLE_DEG;
}

/** Same mapping, in radians, as three.js wants it. */
export function kneeRotationRadians(angleDeg: number): number {
  return (kneeRotationDeg(angleDeg) * Math.PI) / 180;
}

/**
 * Index of the latest recorded frame reached `elapsedMs` after playback began
 * at `fromIndex`.
 *
 * Driven by the trace's own timestamps rather than a fixed wall-clock step, so
 * replay runs at the cadence the session was actually recorded at and stays
 * correct if that cadence is uneven. It only ever returns the index of a real
 * frame — it never interpolates between them and never skips one, because it
 * advances one frame at a time.
 */
export function frameAtElapsed(
  trace: Pick<AngleSample, 'timestamp_ms'>[],
  fromIndex: number,
  elapsedMs: number,
): number {
  if (trace.length === 0) return 0;
  const start = Math.min(Math.max(fromIndex, 0), trace.length - 1);
  const target = trace[start].timestamp_ms + Math.max(elapsedMs, 0);
  let index = start;
  while (index + 1 < trace.length && trace[index + 1].timestamp_ms <= target) {
    index += 1;
  }
  return index;
}

/** Nominal spacing of the trace, used to hold the final frame for one step. */
export function nominalStepMs(trace: Pick<AngleSample, 'timestamp_ms'>[]): number {
  if (trace.length < 2) return 0;
  const gaps: number[] = [];
  for (let i = 1; i < trace.length; i += 1) {
    gaps.push(trace[i].timestamp_ms - trace[i - 1].timestamp_ms);
  }
  gaps.sort((a, b) => a - b);
  // Median, so one long gap (a dropped stretch) does not set the pace.
  return gaps[Math.floor(gaps.length / 2)];
}

/**
 * Why two frames can or cannot be compared. Keeping this a discriminated union
 * means the UI states the actual reason instead of printing a dash and letting
 * the reader guess.
 */
export type Comparison =
  | { kind: 'comparable'; earlier: AngleSample; difference: number }
  | { kind: 'this-frame-missing'; earlier: AngleSample | null }
  | { kind: 'earlier-frame-missing'; earlier: AngleSample }
  | { kind: 'no-earlier-frame'; earlier: null };

/**
 * The earlier-session frame recorded at the same point in time, if there is
 * one.
 *
 * Matched on timestamp, not array position: two sessions are only comparable
 * where they recorded the same moment, and index alignment silently compares
 * unrelated moments as soon as the two traces differ in cadence or length.
 */
export function nearestByTimestamp(
  trace: AngleSample[],
  timestampMs: number,
  toleranceMs: number,
): AngleSample | null {
  let best: AngleSample | null = null;
  let bestDelta = Number.POSITIVE_INFINITY;
  for (const sample of trace) {
    const delta = Math.abs(sample.timestamp_ms - timestampMs);
    if (delta < bestDelta) {
      bestDelta = delta;
      best = sample;
    }
  }
  return bestDelta <= toleranceMs ? best : null;
}

/**
 * Compares this session's frame with the earlier session's frame at the same
 * timestamp. A difference is produced only when both frames carry a real
 * measurement; anything else reports why not.
 */
export function compareAtFrame(
  thisSample: AngleSample | undefined,
  earlierTrace: AngleSample[],
  toleranceMs: number,
): Comparison {
  if (!thisSample) return { kind: 'no-earlier-frame', earlier: null };
  const earlier = nearestByTimestamp(earlierTrace, thisSample.timestamp_ms, toleranceMs);
  if (!earlier) return { kind: 'no-earlier-frame', earlier: null };
  if (thisSample.angle_deg === null) return { kind: 'this-frame-missing', earlier };
  if (earlier.angle_deg === null) return { kind: 'earlier-frame-missing', earlier };
  return {
    kind: 'comparable',
    earlier,
    // Rounded to the one decimal the trace itself carries, so the readout
    // cannot imply precision the stored values do not have.
    difference: Math.round((thisSample.angle_deg - earlier.angle_deg) * 10) / 10,
  };
}

/** The pose at one instant of playback. */
export interface PlayheadPose {
  /** Index of the latest recorded frame at or before the playhead. */
  index: number;
  /**
   * Angle to draw. Equals the recorded value exactly on a frame, a straight
   * line between two recorded values between frames, and null when that frame
   * has no measurement.
   */
  angle: number | null;
  /** True only when `angle` was blended between two recorded frames. */
  interpolated: boolean;
}

/**
 * Display-only smoothing for replay: the angle at `timeMs` on the trace's own
 * timeline, blended linearly between the two surrounding recorded frames.
 *
 * It never invents motion across a gap: if the earlier frame has no
 * measurement the result is null, and if the NEXT frame has none, or the two
 * frames are further apart than `maxGapMs` (a dropped stretch), the earlier
 * value is held rather than drawn towards something unmeasured. The readouts
 * beside the view keep showing recorded frames; this only changes how the limb
 * travels between them.
 */
export function poseAtTime(
  trace: Pick<AngleSample, 'timestamp_ms' | 'angle_deg'>[],
  timeMs: number,
  maxGapMs = Number.POSITIVE_INFINITY,
): PlayheadPose {
  if (trace.length === 0) return { index: 0, angle: null, interpolated: false };
  // Binary search for the last frame with timestamp <= timeMs.
  let low = 0;
  let high = trace.length - 1;
  while (low < high) {
    const mid = Math.ceil((low + high) / 2);
    if (trace[mid].timestamp_ms <= timeMs) low = mid;
    else high = mid - 1;
  }
  const index = low;
  const here = trace[index];
  const next = trace[index + 1];
  if (!next || here.angle_deg === null) {
    return { index, angle: here.angle_deg, interpolated: false };
  }
  const span = next.timestamp_ms - here.timestamp_ms;
  if (next.angle_deg === null || span <= 0 || span > maxGapMs || timeMs <= here.timestamp_ms) {
    return { index, angle: here.angle_deg, interpolated: false };
  }
  const fraction = Math.min((timeMs - here.timestamp_ms) / span, 1);
  return {
    index,
    angle: here.angle_deg + (next.angle_deg - here.angle_deg) * fraction,
    interpolated: true,
  };
}

/**
 * The wedge the knee-angle overlay draws, from the thigh direction round to the
 * shin's CURRENT direction, always the short way so its size is the interior
 * hip-knee-ankle angle.
 *
 * `thighAngle` and `shinRestAngle` are the directions (radians, in the rig's
 * bend plane) from the knee to the hip and to the ankle in the rig's authored
 * straight-leg pose; `rotationZ` is the lower leg's current hinge rotation.
 * Taking the rotation from what is actually drawn keeps the overlay glued to
 * the limb, including while it eases between frames.
 */
export function kneeArcSweep(thighAngle: number, shinRestAngle: number, rotationZ: number) {
  const shin = shinRestAngle + rotationZ;
  const raw = shin - thighAngle;
  // Normalise to (-PI, PI] so the wedge never takes the long way round.
  const delta = Math.atan2(Math.sin(raw), Math.cos(raw));
  return { start: thighAngle, delta, interiorDeg: (Math.abs(delta) * 180) / Math.PI };
}

/** Which way the recorded angle is moving at a frame. */
export type MovementDirection = 'extending' | 'flexing' | 'steady' | 'unknown';

/** Below this change between frames the limb is reported as steady, not moving. */
const STEADY_THRESHOLD_DEG = 0.5;

/**
 * Observed direction of the recorded movement at `index`: the sign of the change
 * from the nearest earlier frame that has a measurement. A rising interior angle
 * is extending, a falling one is flexing. It describes what was recorded; it is
 * not an instruction and implies no target.
 */
export function movementDirectionAt(
  trace: Pick<AngleSample, 'angle_deg'>[],
  index: number,
): MovementDirection {
  const current = trace[index]?.angle_deg;
  if (current === null || current === undefined) return 'unknown';
  for (let i = index - 1; i >= 0; i -= 1) {
    const previous = trace[i].angle_deg;
    if (previous === null) continue;
    const change = current - previous;
    if (Math.abs(change) < STEADY_THRESHOLD_DEG) return 'steady';
    return change > 0 ? 'extending' : 'flexing';
  }
  return 'unknown';
}
