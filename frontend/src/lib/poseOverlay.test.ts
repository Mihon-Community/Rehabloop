import { describe, expect, it } from 'vitest';
import {
  arcPath,
  emaPoint,
  interiorAngleDeg,
  mapLandmarkToBox,
  OVERLAY_BOX_HEIGHT,
  OVERLAY_BOX_WIDTH,
  sectorPath,
  signedSweep,
} from './poseOverlay';

describe('mapLandmarkToBox', () => {
  it('is the identity scale for a 4:3 source', () => {
    expect(mapLandmarkToBox({ x: 0.25, y: 0.5 }, { width: 640, height: 480 })).toEqual({
      x: 100,
      y: 150,
    });
  });

  it('centre-crops a 16:9 source into the 4:3 box like object-fit: cover', () => {
    const src = { width: 1920, height: 1080 };
    // Visible width fraction = (4/3) / (16/9) = 0.75, offset 0.125.
    expect(mapLandmarkToBox({ x: 0.5, y: 0.5 }, src).x).toBeCloseTo(OVERLAY_BOX_WIDTH / 2);
    expect(mapLandmarkToBox({ x: 0.125, y: 0.5 }, src).x).toBeCloseTo(0);
    expect(mapLandmarkToBox({ x: 0.875, y: 0.5 }, src).x).toBeCloseTo(OVERLAY_BOX_WIDTH);
    // Cropped-out points land outside the box (SVG clips them).
    expect(mapLandmarkToBox({ x: 0, y: 0.5 }, src).x).toBeLessThan(0);
    expect(mapLandmarkToBox({ x: 1, y: 0.5 }, src).x).toBeGreaterThan(OVERLAY_BOX_WIDTH);
    // Y is untouched for a wider source.
    expect(mapLandmarkToBox({ x: 0.5, y: 0.25 }, src).y).toBeCloseTo(OVERLAY_BOX_HEIGHT / 4);
  });

  it('centre-crops a portrait source vertically', () => {
    const src = { width: 480, height: 640 }; // 3:4, narrower than the box
    // Visible height fraction = (3/4) / (4/3) = 0.5625, offset 0.21875.
    expect(mapLandmarkToBox({ x: 0.5, y: 0.5 }, src).y).toBeCloseTo(OVERLAY_BOX_HEIGHT / 2);
    expect(mapLandmarkToBox({ x: 0.5, y: 0 }, src).y).toBeLessThan(0);
  });

  it('falls back to a straight scale when the video size is unknown', () => {
    expect(mapLandmarkToBox({ x: 0.5, y: 0.5 }, null)).toEqual({ x: 200, y: 150 });
    expect(mapLandmarkToBox({ x: 0.5, y: 0.5 }, { width: 0, height: 0 })).toEqual({
      x: 200,
      y: 150,
    });
  });

  it('mirrors x for a selfie preview', () => {
    const src = { width: 640, height: 480 };
    expect(mapLandmarkToBox({ x: 0.25, y: 0.5 }, src, true).x).toBeCloseTo(300);
    expect(mapLandmarkToBox({ x: 0.25, y: 0.5 }, src, false).x).toBeCloseTo(100);
  });
});

describe('interiorAngleDeg', () => {
  it('measures right, straight and folded angles at the middle joint', () => {
    expect(interiorAngleDeg({ x: 1, y: 0 }, { x: 0, y: 0 }, { x: 0, y: 1 })).toBeCloseTo(90);
    expect(interiorAngleDeg({ x: 1, y: 0 }, { x: 0, y: 0 }, { x: -1, y: 0 })).toBeCloseTo(180);
    expect(interiorAngleDeg({ x: 1, y: 0 }, { x: 0, y: 0 }, { x: 1, y: 0.001 })).toBeLessThan(1);
  });
});

describe('arc and sector paths', () => {
  it('builds an arc in the sweep direction with round coordinates', () => {
    const d = arcPath({ x: 0, y: 0 }, 10, 0, Math.PI / 2);
    expect(d).toBe('M 10 0 A 10 10 0 0 1 0 10');
  });

  it('builds a filled sector from the centre', () => {
    const d = sectorPath({ x: 0, y: 0 }, 10, 0, Math.PI / 2);
    expect(d).toBe('M 0 0 L 10 0 A 10 10 0 0 1 0 10 Z');
  });

  it('takes the shortest signed sweep', () => {
    expect(signedSweep(0, Math.PI / 2)).toBeCloseTo(Math.PI / 2);
    expect(signedSweep(0, (3 * Math.PI) / 2)).toBeCloseTo(-Math.PI / 2);
  });
});

describe('emaPoint', () => {
  it('snaps without a previous point and otherwise moves part-way', () => {
    expect(emaPoint(undefined, { x: 10, y: 20 }, 0.4)).toEqual({ x: 10, y: 20 });
    expect(emaPoint({ x: 0, y: 0 }, { x: 10, y: 20 }, 0.4)).toEqual({ x: 4, y: 8 });
  });
});
