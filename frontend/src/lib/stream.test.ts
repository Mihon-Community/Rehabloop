import { describe, expect, it } from 'vitest';
import { demoMeasurements, demoWarnings } from './mocks/fixtures';
import {
  frameSequenceStorageKey,
  frameTimestampStorageKey,
  initialStreamState,
  nextFrameTimestamp,
  readLastFrameTimestamp,
  readNextFrameSequence,
  reduceStreamEvent,
  writeLastFrameTimestamp,
  writeNextFrameSequence,
} from './stream';

describe('frame timestamp persistence', () => {
  it('keys by session and survives remounts', () => {
    const key = frameTimestampStorageKey('session-1');
    expect(key).toBe('rehab-loop-frame-ts:session-1');
    writeLastFrameTimestamp(key, 1234);
    expect(readLastFrameTimestamp(key)).toBe(1234);
    expect(readLastFrameTimestamp(frameTimestampStorageKey('session-2'))).toBe(-1);
    expect(readLastFrameTimestamp(undefined)).toBe(-1);
  });
});

describe('frame sequence persistence', () => {
  it('keys by session and survives remounts', () => {
    const key = frameSequenceStorageKey('session-1');
    expect(key).toBe('rehab-loop-frame-seq:session-1');
    // A new session starts at sequence 0; after frames were sent the next
    // sequence is recovered instead of resetting, so a remount cannot look
    // like a new stream to the fixture replay.
    expect(readNextFrameSequence(key)).toBe(0);
    writeNextFrameSequence(key, 137);
    expect(readNextFrameSequence(key)).toBe(137);
    expect(readNextFrameSequence(frameSequenceStorageKey('session-2'))).toBe(0);
    expect(readNextFrameSequence(undefined)).toBe(0);
    expect(readNextFrameSequence('')).toBe(0);
  });
});

describe('nextFrameTimestamp', () => {
  it('keeps wall-clock time when it is ahead', () => {
    expect(nextFrameTimestamp(1000, 500)).toBe(1000);
  });

  it('never sends a timestamp backwards after a remount', () => {
    expect(nextFrameTimestamp(100, 1000)).toBe(1001);
  });

  it('starts at zero for the first frame', () => {
    expect(nextFrameTimestamp(0, -1)).toBe(0);
  });
});

describe('live stream event handling', () => {
  it('accepts an in-order measurement', () => {
    const next = reduceStreamEvent(initialStreamState, demoMeasurements[0]);
    expect(next.latest?.rep_count).toBe(0);
    expect(next.lastSequence).toBe(demoMeasurements[0].sequence);
  });

  it('ignores duplicate and out-of-order sequences', () => {
    const once = reduceStreamEvent(initialStreamState, demoMeasurements[1]);
    const duplicate = reduceStreamEvent(once, demoMeasurements[1]);
    const stale = reduceStreamEvent(once, { ...demoMeasurements[2], sequence: 1 });
    expect(duplicate).toBe(once);
    expect(stale).toBe(once);
  });

  it('never counts a low-quality measurement as the latest value', () => {
    const unusable = {
      ...demoMeasurements[0],
      sequence: 9,
      quality: { usable: false, reason: 'LANDMARK_LOW_CONFIDENCE', confidence: 0.2 },
    };
    const next = reduceStreamEvent(initialStreamState, unusable);
    expect(next.latest).toBeUndefined();
    expect(next.lastSequence).toBe(9);
  });

  it('collects quality warnings with their plain-language message', () => {
    const next = reduceStreamEvent(initialStreamState, demoWarnings[0]);
    expect(next.warnings[0].message).toMatch(/full lower leg is visible/);
  });
});
