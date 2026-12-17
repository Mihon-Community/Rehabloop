/**
 * Preloaded voice-cue playback for the live session screen.
 *
 * Measured before this module (fixture session, localhost): the movement
 * pipeline delivered a cue ~136 ms after its frame was sent, but the cue
 * MP3 was fetched over the network only when the cue arrived (median
 * 442 ms), so sound started ~560–770 ms after the frame. This player
 * preloads and decodes the exercise's cue set once at session start and
 * plays from memory, drops cues that are already stale when they arrive,
 * and keeps at most one pending cue (a newer cue supersedes an older
 * queued one instead of playing late). Rep cues pre-empt immediately.
 * Cues whose audio was not preloaded fall back to the injected
 * fetch-and-play path so captions/audio still work.
 */

export const VOICE_STALE_MS = 700;

export interface AudioBufferLike {
  duration: number;
  sampleRate: number;
  getChannelData(channel: number): Float32Array;
}

export interface AudioSourceLike {
  buffer: AudioBufferLike | null;
  onended: ((ev: never) => void) | null;
  connect(destination: unknown): void;
  start(when: number, offset: number): void;
  stop(): void;
}

export interface AudioContextLike {
  decodeAudioData(data: ArrayBuffer): Promise<AudioBufferLike>;
  createBufferSource(): AudioSourceLike;
  resume(): Promise<void>;
  readonly currentTime: number;
  readonly destination: unknown;
  readonly state?: string;
}

export interface VoiceCueToPlay {
  cue_id: string;
  timestamp_ms: number;
  audio_url: string | null;
}

export interface VoicePlayerDeps {
  /** Fetch raw MP3 bytes for preloading; null when unavailable. */
  fetchBytes: (cueId: string) => Promise<ArrayBuffer | null>;
  createContext: () => AudioContextLike;
  /** Session-clock elapsed ms, comparable with cue timestamps. */
  sessionElapsedMs: () => number;
  now?: () => number;
  /** Fallback used when a cue was not preloaded: play its URL, resolve at end. */
  fallbackPlay?: (audioUrl: string) => Promise<void>;
  fallbackStop?: () => void;
  log?: (entry: Record<string, unknown>) => void;
}

export type CuePlayResult = 'played' | 'queued' | 'dropped-stale' | 'missing' | 'muted';

/** Seconds of near-silence at the head of a buffer (MP3 encoder padding). */
export function leadingSilenceSec(
  buffer: AudioBufferLike,
  threshold = 0.02,
  maxSkipSec = 0.25,
): number {
  const channel = buffer.getChannelData(0);
  const limit = Math.min(channel.length, Math.floor(maxSkipSec * buffer.sampleRate));
  for (let i = 0; i < limit; i += 1) {
    if (Math.abs(channel[i]) > threshold) return i / buffer.sampleRate;
  }
  return limit / buffer.sampleRate;
}

interface DecodedCue {
  buffer: AudioBufferLike;
  offsetSec: number;
}

export class VoiceCuePlayer {
  private readonly buffers = new Map<string, DecodedCue>();
  private context: AudioContextLike | null = null;
  private currentSource: AudioSourceLike | null = null;
  private fallbackPlaying = false;
  private pending: { cue: VoiceCueToPlay; receivedAt: number } | null = null;
  private muted = false;
  private disposed = false;

  constructor(private readonly deps: VoicePlayerDeps) {}

  private log(entry: Record<string, unknown>): void {
    this.deps.log?.({ t: this.deps.now?.() ?? performance.now(), ...entry });
  }

  /** Fetch + decode every given cue id once. Failures just leave gaps. */
  async preload(cueIds: readonly string[]): Promise<void> {
    // Revive after dispose(): React StrictMode mounts, unmounts and remounts
    // the live screen in development, and the remount re-runs preload.
    this.disposed = false;
    let context: AudioContextLike;
    try {
      context = this.context ?? this.deps.createContext();
    } catch {
      return;
    }
    this.context = context;
    await Promise.allSettled(
      [...new Set(cueIds)].map(async (cueId) => {
        if (this.buffers.has(cueId)) return;
        const bytes = await this.deps.fetchBytes(cueId).catch(() => null);
        if (!bytes || this.disposed) return;
        try {
          const buffer = await context.decodeAudioData(bytes);
          this.buffers.set(cueId, { buffer, offsetSec: leadingSilenceSec(buffer) });
        } catch {
          // Undecodable audio: the fallback path covers it at cue time.
        }
      }),
    );
    this.log({ event: 'preload-done', loaded: [...this.buffers.keys()] });
  }

  setMuted(muted: boolean): void {
    this.muted = muted;
    if (muted) this.stopAll();
  }

  /** Stop whatever is sounding and drop any pending cue. */
  stopAll(): void {
    this.pending = null;
    this.stopCurrentSource();
    if (this.fallbackPlaying) {
      this.fallbackPlaying = false;
      this.deps.fallbackStop?.();
    }
  }

  dispose(): void {
    this.disposed = true;
    this.stopAll();
  }

  private get busy(): boolean {
    return this.currentSource !== null || this.fallbackPlaying;
  }

  private stopCurrentSource(): void {
    const source = this.currentSource;
    this.currentSource = null;
    if (source) {
      source.onended = null;
      try {
        source.stop();
      } catch {
        // Already stopped.
      }
    }
  }

  play(cue: VoiceCueToPlay): CuePlayResult {
    const receivedAt = this.deps.now?.() ?? performance.now();
    if (this.disposed || this.muted) return this.disposed ? 'missing' : 'muted';
    const ageMs = this.deps.sessionElapsedMs() - cue.timestamp_ms;
    if (ageMs > VOICE_STALE_MS) {
      this.log({ event: 'cue-dropped-stale', cue_id: cue.cue_id, ageMs: Math.round(ageMs) });
      return 'dropped-stale';
    }
    const isRep = cue.cue_id.startsWith('rep_');
    if (this.busy && !isRep) {
      // One pending slot: a newer cue supersedes the queued one.
      this.pending = { cue, receivedAt };
      this.log({ event: 'cue-queued', cue_id: cue.cue_id, ageMs: Math.round(ageMs) });
      return 'queued';
    }
    if (isRep) {
      this.pending = null;
      this.stopAll();
    }
    return this.startNow(cue, receivedAt) ? 'played' : 'missing';
  }

  private startNow(cue: VoiceCueToPlay, receivedAt?: number): boolean {
    const startedAt = this.deps.now?.() ?? performance.now();
    const receiveToPlayMs = receivedAt === undefined ? 0 : Math.round(startedAt - receivedAt);
    const decoded = this.buffers.get(cue.cue_id);
    const context = this.context;
    if (decoded && context) {
      void context.resume().catch(() => undefined);
      const source = context.createBufferSource();
      source.buffer = decoded.buffer;
      source.connect(context.destination);
      this.currentSource = source;
      source.onended = () => {
        if (this.currentSource === source) this.currentSource = null;
        this.drainPending();
      };
      source.start(0, decoded.offsetSec);
      this.log({
        event: 'cue-played',
        cue_id: cue.cue_id,
        via: 'buffer',
        offsetMs: Math.round(decoded.offsetSec * 1000),
        receiveToPlayMs,
      });
      return true;
    }
    if (cue.audio_url && this.deps.fallbackPlay) {
      this.fallbackPlaying = true;
      this.log({ event: 'cue-played', cue_id: cue.cue_id, via: 'fallback', receiveToPlayMs });
      void this.deps
        .fallbackPlay(cue.audio_url)
        .catch(() => undefined)
        .finally(() => {
          this.fallbackPlaying = false;
          this.drainPending();
        });
      return true;
    }
    this.log({ event: 'cue-missing', cue_id: cue.cue_id });
    return false;
  }

  private drainPending(): void {
    const pending = this.pending;
    this.pending = null;
    if (!pending || this.disposed || this.muted || this.busy) return;
    const ageMs = this.deps.sessionElapsedMs() - pending.cue.timestamp_ms;
    if (ageMs > VOICE_STALE_MS) {
      this.log({
        event: 'cue-dropped-stale',
        cue_id: pending.cue.cue_id,
        ageMs: Math.round(ageMs),
      });
      return;
    }
    this.startNow(pending.cue, pending.receivedAt);
  }
}
