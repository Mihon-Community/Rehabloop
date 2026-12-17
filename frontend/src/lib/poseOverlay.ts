/**
 * Geometry for the live pose overlay.
 *
 * The preview box is aspect-ratio 4/3 and the video fills it with
 * object-fit: cover. A webcam frame is usually 16:9, so the browser crops
 * it centrally to fit the box. Landmarks arrive normalized to the FULL
 * frame, so mapping them straight onto the 4/3 box misaligns them with
 * the visible limb. mapLandmarkToBox applies the same centre crop the
 * browser applied, in a 400x300 box coordinate space.
 */

export const OVERLAY_BOX_WIDTH = 400;
export const OVERLAY_BOX_HEIGHT = 300;
export const OVERLAY_BOX_ASPECT = OVERLAY_BOX_WIDTH / OVERLAY_BOX_HEIGHT;

export interface BoxPoint {
  x: number;
  y: number;
}

/**
 * Map a full-frame normalized landmark (0-1, origin top-left) into box
 * coordinates under object-fit: cover centre-crop. Points outside the
 * visible crop land outside the box (the SVG clips them). When mirrored
 * is true the preview is shown as a selfie view, so x flips first.
 */
export function mapLandmarkToBox(
  point: BoxPoint,
  videoSize: { width: number; height: number } | null | undefined,
  mirrored = false,
): BoxPoint {
  const nx = mirrored ? 1 - point.x : point.x;
  const ny = point.y;
  const width = videoSize?.width ?? 0;
  const height = videoSize?.height ?? 0;
  if (width <= 0 || height <= 0) {
    return { x: nx * OVERLAY_BOX_WIDTH, y: ny * OVERLAY_BOX_HEIGHT };
  }
  const srcAspect = width / height;
  if (srcAspect > OVERLAY_BOX_ASPECT) {
    // Wider source: left/right cropped. Visible fraction of the width:
    const visible = OVERLAY_BOX_ASPECT / srcAspect;
    const offset = (1 - visible) / 2;
    return {
      x: ((nx - offset) / visible) * OVERLAY_BOX_WIDTH,
      y: ny * OVERLAY_BOX_HEIGHT,
    };
  }
  if (srcAspect < OVERLAY_BOX_ASPECT) {
    // Taller source: top/bottom cropped.
    const visible = srcAspect / OVERLAY_BOX_ASPECT;
    const offset = (1 - visible) / 2;
    return {
      x: nx * OVERLAY_BOX_WIDTH,
      y: ((ny - offset) / visible) * OVERLAY_BOX_HEIGHT,
    };
  }
  return { x: nx * OVERLAY_BOX_WIDTH, y: ny * OVERLAY_BOX_HEIGHT };
}

/** Interior angle at b (degrees, 0-180) of points a-b-c. */
export function interiorAngleDeg(a: BoxPoint, b: BoxPoint, c: BoxPoint): number {
  const v1 = { x: a.x - b.x, y: a.y - b.y };
  const v2 = { x: c.x - b.x, y: c.y - b.y };
  const n1 = Math.hypot(v1.x, v1.y);
  const n2 = Math.hypot(v2.x, v2.y);
  if (n1 === 0 || n2 === 0) return 0;
  const cos = Math.min(1, Math.max(-1, (v1.x * v2.x + v1.y * v2.y) / (n1 * n2)));
  return (Math.acos(cos) * 180) / Math.PI;
}

function polar(center: BoxPoint, radius: number, angleRad: number): BoxPoint {
  return { x: center.x + radius * Math.cos(angleRad), y: center.y + radius * Math.sin(angleRad) };
}

const fmt = (n: number) => Math.round(n * 100) / 100;

/** SVG arc path from startAngle sweeping `sweepRad` (signed) at radius. */
export function arcPath(
  center: BoxPoint,
  radius: number,
  startAngleRad: number,
  sweepRad: number,
): string {
  const start = polar(center, radius, startAngleRad);
  const end = polar(center, radius, startAngleRad + sweepRad);
  const largeArc = Math.abs(sweepRad) > Math.PI ? 1 : 0;
  const sweepFlag = sweepRad >= 0 ? 1 : 0;
  return `M ${fmt(start.x)} ${fmt(start.y)} A ${fmt(radius)} ${fmt(radius)} 0 ${largeArc} ${sweepFlag} ${fmt(end.x)} ${fmt(end.y)}`;
}

/** Filled wedge (pie slice) from startAngle sweeping `sweepRad` at radius. */
export function sectorPath(
  center: BoxPoint,
  radius: number,
  startAngleRad: number,
  sweepRad: number,
): string {
  const start = polar(center, radius, startAngleRad);
  const end = polar(center, radius, startAngleRad + sweepRad);
  const largeArc = Math.abs(sweepRad) > Math.PI ? 1 : 0;
  const sweepFlag = sweepRad >= 0 ? 1 : 0;
  return [
    `M ${fmt(center.x)} ${fmt(center.y)}`,
    `L ${fmt(start.x)} ${fmt(start.y)}`,
    `A ${fmt(radius)} ${fmt(radius)} 0 ${largeArc} ${sweepFlag} ${fmt(end.x)} ${fmt(end.y)}`,
    'Z',
  ].join(' ');
}

/** Shortest signed rotation from angle `from` to angle `to` (radians). */
export function signedSweep(fromRad: number, toRad: number): number {
  let delta = toRad - fromRad;
  while (delta > Math.PI) delta -= 2 * Math.PI;
  while (delta < -Math.PI) delta += 2 * Math.PI;
  return delta;
}

/** One EMA step; alpha 1 snaps, small alpha lags. */
export function emaPoint(prev: BoxPoint | undefined, next: BoxPoint, alpha: number): BoxPoint {
  if (!prev) return next;
  return {
    x: prev.x + (next.x - prev.x) * alpha,
    y: prev.y + (next.y - prev.y) * alpha,
  };
}

export const PHASE_COLORS: Record<string, string> = {
  REST: '#a8bfcc',
  EXTENDING: '#f0b64a',
  TARGET_HOLD: '#4cc38a',
  RETURNING: '#64a8e8',
  INVALID: '#d97b7b',
  PAUSED: '#a8bfcc',
};

export function phaseColor(state: string | undefined): string {
  return PHASE_COLORS[state ?? ''] ?? PHASE_COLORS.REST;
}
