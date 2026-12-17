import type { MeasurementEvent, QualityWarningEvent, VoiceCueEvent } from '../types';

/**
 * Monotonic frame timestamp for the session stream.
 *
 * The backend rejects a timestamp that does not increase. Elapsed time since
 * the server-side session start is normal, but a remounted live screen (pause
 * resume, reload) can reset its clock, so fall back to one millisecond past
 * the last value instead of sending a NON_MONOTONIC_TIMESTAMP warning.
 */
export function frameTimestampStorageKey(sessionId: string | undefined): string {
  return sessionId ? `rehab-loop-frame-ts:${sessionId}` : '';
}

/** Read the last frame timestamp for a session, or -1 when absent. */
export function readLastFrameTimestamp(key: string | undefined): number {
  if (!key || typeof window === 'undefined') return -1;
  const stored = window.sessionStorage.getItem(key);
  if (stored === null) return -1;
  const parsed = Number(stored);
  return Number.isFinite(parsed) ? parsed : -1;
}

/** Persist the last frame timestamp for a session. */
export function writeLastFrameTimestamp(key: string | undefined, timestamp: number): void {
  if (!key || typeof window === 'undefined') return;
  window.sessionStorage.setItem(key, String(timestamp));
}

export function nextFrameTimestamp(elapsedMs: number, previousMs: number): number {
  return Math.max(elapsedMs, previousMs + 1);
}

/**
 * Frame sequence persistence, mirroring the timestamp helpers above.
 *
 * The sequence counter must survive a remount for the same reason the
 * timestamp does: the vision fixture replay restarts its labelled sequence
 * when it sees a non-increasing sequence, so a remounted live screen that
 * reset its counter to 0 would replay reps already counted in this session
 * (fixture-mode over-count). A genuinely new session has a new session id
 * and therefore starts at 0. The stored value is the NEXT sequence to send.
 */
export function frameSequenceStorageKey(sessionId: string | undefined): string {
  return sessionId ? `rehab-loop-frame-seq:${sessionId}` : '';
}

/** Read the next frame sequence for a session, or 0 when absent. */
export function readNextFrameSequence(key: string | undefined): number {
  const stored = readLastFrameTimestamp(key);
  return stored > 0 ? stored : 0;
}

/** Persist the next frame sequence for a session. */
export function writeNextFrameSequence(key: string | undefined, sequence: number): void {
  writeLastFrameTimestamp(key, sequence);
}

export function isVoiceCueEvent(event: { type: string }): event is VoiceCueEvent {
  return event.type === 'voice_cue';
}

export interface StreamState {
  lastSequence: number;
  latest?: MeasurementEvent;
  warnings: QualityWarningEvent[];
}

// -1 so a legitimate first event at sequence 0 is not rejected as stale.
export const initialStreamState: StreamState = { lastSequence: -1, warnings: [] };

/**
 * Reject duplicate, stale or out-of-order frames (contract Section: WebSocket
 * event contract). Low-confidence measurements are NOT counted as reps: the
 * backend owns the state machine; the UI only displays what it receives.
 */
export function reduceStreamEvent(
  state: StreamState,
  event: MeasurementEvent | QualityWarningEvent,
): StreamState {
  if (!Number.isFinite(event.sequence) || event.sequence <= state.lastSequence) return state;

  if (event.type === 'measurement' && !event.quality.usable) {
    return { ...state, lastSequence: event.sequence };
  }

  if (event.type === 'measurement') {
    return { ...state, lastSequence: event.sequence, latest: event };
  }
  return { ...state, lastSequence: event.sequence, warnings: [...state.warnings, event] };
}
