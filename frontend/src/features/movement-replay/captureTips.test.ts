import { describe, expect, it } from 'vitest';
import { captureTipsFor, GENERAL_CAPTURE_TIPS } from './captureTips';

describe('capture tips', () => {
  it('maps known quality flags to specific tips and ignores unknown ones', () => {
    expect(
      captureTipsFor(['ANKLE_LANDMARK_LOW_CONFIDENCE', 'SOMETHING_ELSE']).map((t) => t.id),
    ).toEqual(['flag-ankle']);
    expect(captureTipsFor([])).toEqual([]);
  });

  it('never instructs the patient on how far or how hard to move', () => {
    const all = [
      ...GENERAL_CAPTURE_TIPS,
      ...captureTipsFor(['CAMERA_SIDE_VIEW_ASSUMED', 'ANKLE_LANDMARK_LOW_CONFIDENCE']),
    ];
    for (const tip of all) {
      expect(tip.text).not.toMatch(
        /\b(push|stretch|degrees?|reps?|repeat|increase|aim for|target)\b/i,
      );
    }
  });
});
