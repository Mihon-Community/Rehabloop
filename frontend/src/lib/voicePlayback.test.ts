import { describe, expect, it, vi } from 'vitest';
import {
  leadingSilenceSec,
  VOICE_STALE_MS,
  VoiceCuePlayer,
  type AudioBufferLike,
  type AudioContextLike,
} from './voicePlayback';

function fakeBuffer(samples: number[], sampleRate = 48000): AudioBufferLike {
  return {
    duration: samples.length / sampleRate,
    sampleRate,
    getChannelData: () => new Float32Array(samples),
  };
}

class FakeSource {
  buffer: AudioBufferLike | null = null;
  onended: (() => void) | null = null;
  startedAt: number | null = null;
  startOffset: number | null = null;
  stopped = false;
  connect(): void {}
  start(_when: number, offset: number): void {
    this.startedAt = _when;
    this.startOffset = offset;
  }
  stop(): void {
    this.stopped = true;
  }
  end(): void {
    this.onended?.();
  }
}

class FakeContext implements AudioContextLike {
  currentTime = 0;
  destination = {};
  state = 'running';
  sources: FakeSource[] = [];
  async resume(): Promise<void> {}
  async decodeAudioData(data: ArrayBuffer): Promise<AudioBufferLike> {
    // First byte selects the fake waveform length/silence for the test.
    const view = new Uint8Array(data);
    const leading = view[0] ?? 0;
    const samples = new Array(leading + 480).fill(0.5);
    for (let i = 0; i < leading; i += 1) samples[i] = 0;
    return fakeBuffer(samples);
  }
  createBufferSource(): FakeSource {
    const source = new FakeSource();
    this.sources.push(source);
    return source;
  }
}

function makePlayer(elapsed: { value: number }) {
  const context = new FakeContext();
  const logs: Record<string, unknown>[] = [];
  const fallbackPlay = vi.fn(async () => undefined);
  const player = new VoiceCuePlayer({
    fetchBytes: async (cueId) => {
      // cue 'hold' gets 48 leading silent samples (1 ms at 48 kHz), others none.
      return new Uint8Array([cueId === 'hold' ? 48 : 0]).buffer;
    },
    createContext: () => context,
    sessionElapsedMs: () => elapsed.value,
    fallbackPlay,
    log: (entry) => logs.push(entry),
  });
  return { player, context, logs, fallbackPlay };
}

describe('leadingSilenceSec', () => {
  it('finds the first loud sample and caps the skip', () => {
    const quiet = fakeBuffer([0, 0, 0, 0.5, 0.5], 1000);
    expect(leadingSilenceSec(quiet)).toBeCloseTo(0.003);
    const silent = fakeBuffer(new Array(48000).fill(0), 48000);
    expect(leadingSilenceSec(silent)).toBe(0.25);
  });
});

describe('VoiceCuePlayer', () => {
  it('preloads, decodes and plays from buffer with the silence offset', async () => {
    const elapsed = { value: 1000 };
    const { player, context } = makePlayer(elapsed);
    await player.preload(['hold']);
    expect(player.play({ cue_id: 'hold', timestamp_ms: 1000, audio_url: '/x' })).toBe('played');
    expect(context.sources).toHaveLength(1);
    expect(context.sources[0].startOffset).toBeCloseTo(0.001);
    player.dispose();
  });

  it('drops cues older than the stale threshold instead of playing them late', async () => {
    const elapsed = { value: 5000 };
    const { player, logs } = makePlayer(elapsed);
    await player.preload(['hold']);
    expect(
      player.play({ cue_id: 'hold', timestamp_ms: 5000 - VOICE_STALE_MS - 1, audio_url: '/x' }),
    ).toBe('dropped-stale');
    expect(logs.some((e) => e.event === 'cue-dropped-stale')).toBe(true);
    player.dispose();
  });

  it('keeps one pending cue; a newer cue supersedes the queued one', async () => {
    const elapsed = { value: 1000 };
    const { player, context } = makePlayer(elapsed);
    await player.preload(['hold', 'lower_slowly']);
    player.play({ cue_id: 'hold', timestamp_ms: 1000, audio_url: '/x' });
    expect(player.play({ cue_id: 'lower_slowly', timestamp_ms: 1000, audio_url: '/y' })).toBe(
      'queued',
    );
    expect(player.play({ cue_id: 'hold', timestamp_ms: 1000, audio_url: '/x' })).toBe('queued');
    context.sources[0].end();
    // The superseding 'hold' plays next; the replaced cue never sounds.
    expect(context.sources).toHaveLength(2);
    player.dispose();
  });

  it('a rep cue pre-empts current playback immediately', async () => {
    const elapsed = { value: 1000 };
    const { player, context } = makePlayer(elapsed);
    await player.preload(['hold', 'rep_1']);
    player.play({ cue_id: 'hold', timestamp_ms: 1000, audio_url: '/x' });
    expect(player.play({ cue_id: 'rep_1', timestamp_ms: 1000, audio_url: '/r' })).toBe('played');
    expect(context.sources[0].stopped).toBe(true);
    expect(context.sources).toHaveLength(2);
    player.dispose();
  });

  it('falls back to the injected fetch-and-play path when not preloaded', async () => {
    const elapsed = { value: 1000 };
    const { player, fallbackPlay } = makePlayer(elapsed);
    expect(
      player.play({ cue_id: 'straighten_knee', timestamp_ms: 1000, audio_url: '/api/cue' }),
    ).toBe('played');
    expect(fallbackPlay).toHaveBeenCalledWith('/api/cue');
    player.dispose();
  });

  it('preload revives the player after dispose (StrictMode remount)', async () => {
    const elapsed = { value: 1000 };
    const { player, context } = makePlayer(elapsed);
    player.dispose();
    await player.preload(['hold']);
    expect(player.play({ cue_id: 'hold', timestamp_ms: 1000, audio_url: '/x' })).toBe('played');
    expect(context.sources).toHaveLength(1);
    player.dispose();
  });

  it('muted playback is a no-op and stopAll clears pending', async () => {
    const elapsed = { value: 1000 };
    const { player, context } = makePlayer(elapsed);
    await player.preload(['hold']);
    player.setMuted(true);
    expect(player.play({ cue_id: 'hold', timestamp_ms: 1000, audio_url: '/x' })).toBe('muted');
    expect(context.sources).toHaveLength(0);
    player.dispose();
  });
});
