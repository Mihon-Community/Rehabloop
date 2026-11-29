/**
 * Guidance for getting a more reliable MEASUREMENT. It is about camera, framing
 * and lighting only. It never tells the patient how far or how hard to move:
 * exercise targets belong to the clinician's protocol, not to this app.
 */
export interface CaptureTip {
  id: string;
  text: string;
}

export const GENERAL_CAPTURE_TIPS: CaptureTip[] = [
  {
    id: 'side-on',
    text: 'Place the camera side-on to the leg, at about knee height, so the bend is seen in profile.',
  },
  {
    id: 'whole-leg',
    text: 'Keep the hip, knee, ankle and foot all in frame for the whole movement.',
  },
  {
    id: 'steady',
    text: 'Rest the device on something steady and keep it still while recording.',
  },
  {
    id: 'light',
    text: 'Use even, bright lighting and a plain background; avoid strong backlight.',
  },
  {
    id: 'fit',
    text: 'Wear fitted clothing so the knee and ankle outline stay visible.',
  },
];

/** Extra, specific tips for the quality flags this app actually raises. */
const FLAG_TIPS: Record<string, CaptureTip> = {
  CAMERA_SIDE_VIEW_ASSUMED: {
    id: 'flag-side-view',
    text: 'The side view is assumed, not confirmed. Re-check that the camera is square to the side of the leg.',
  },
  ANKLE_LANDMARK_LOW_CONFIDENCE: {
    id: 'flag-ankle',
    text: 'The ankle was hard to see in some frames. Keep the ankle and foot fully in frame and well lit.',
  },
};

/** Tips for the flags present on a session, in addition to the general ones. */
export function captureTipsFor(flags: readonly string[]): CaptureTip[] {
  return flags.flatMap((flag) => (FLAG_TIPS[flag] ? [FLAG_TIPS[flag]] : []));
}
