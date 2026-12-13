import { describe, expect, it, vi } from 'vitest';
import { ApiError } from './api';
import type { Exercise, Protocol } from '../types';

vi.mock('./api', async () => {
  const actual = await vi.importActual<typeof import('./api')>('./api');
  return {
    ...actual,
    api: { getSession: vi.fn(), myProtocols: vi.fn(), getExercises: vi.fn() },
  };
});

import { api } from './api';
import { loadProtocols, loadSession, toProtocolView } from './data';

const liveProtocol: Protocol = {
  id: '00000000-0000-0000-0000-000000000101',
  patient_id: '00000000-0000-0000-0000-000000000001',
  clinician_id: '00000000-0000-0000-0000-000000000002',
  protocol_name: 'Seated knee extension',
  version: 3,
  parameters: {
    side: 'right',
    camera: 'side',
    hold_ms: 400,
    target_reps: 8,
    target_min_deg: 110,
    target_max_deg: 125,
    rest_min_deg: 70,
    rest_max_deg: 80,
  },
  approved_at: '2026-11-24T12:05:27Z',
  active: true,
};

describe('loadSession fallback', () => {
  it('falls back to a labelled fixture when the id is unparseable', async () => {
    // Regression: the scaffold routes use `session-demo-1`, which the backend
    // rejects with 422 because the route declares a UUID. That used to escape
    // as a hard error reading "Session could not be loaded".
    vi.mocked(api.getSession).mockRejectedValue(
      new ApiError(422, { detail: 'Invalid request payload', code: 'VALIDATION_ERROR' }),
    );

    const result = await loadSession('session-demo-1');

    expect(result.source).toBe('simulated');
    expect(result.data.session_id).toBeTruthy();
  });

  it('rethrows a refusal instead of masking it with fixtures', async () => {
    vi.mocked(api.getSession).mockRejectedValue(
      new ApiError(401, { detail: 'Authentication required', code: 'UNAUTHENTICATED' }),
    );

    await expect(loadSession('00000000-0000-0000-0000-000000000001')).rejects.toBeInstanceOf(
      ApiError,
    );
  });
  it('reports an unknown real session instead of showing the fixture as it', async () => {
    vi.mocked(api.getSession).mockRejectedValue(
      new ApiError(404, { detail: 'Session not found', code: 'NOT_FOUND' }),
    );

    await expect(loadSession('00000000-0000-0000-0000-0000000000ff')).rejects.toMatchObject({
      status: 404,
    });
  });

  it('still uses the fixture when the backend is unreachable', async () => {
    vi.mocked(api.getSession).mockRejectedValue(new TypeError('Failed to fetch'));

    const result = await loadSession('00000000-0000-0000-0000-0000000000ff');

    expect(result.source).toBe('simulated');
  });
});

describe('toProtocolView with the exercise catalog', () => {
  const elbow: Exercise = {
    id: 'elbow_flexion',
    name: 'Elbow flexion',
    measured_joint: 'elbow',
    landmarks: {
      left: ['left_shoulder', 'left_elbow', 'left_wrist'],
      right: ['right_shoulder', 'right_elbow', 'right_wrist'],
    },
    camera_view: 'side',
    direction: 'closes',
    visibility: 'arm',
    cue_ids: ['start_position', 'bend_arm', 'hold', 'return_arm'],
    mapping_version: 'rehabloop-multi-map-1.0',
    movenet_mapping_version: 'rehabloop-movenet-multi-map-1.0',
    analytics_version: 'elbow-flexion-engine-0.1.0',
    enabled: true,
  };

  it('uses the catalog joint and camera view instead of knee defaults', () => {
    const protocol: Protocol = {
      ...liveProtocol,
      protocol_name: 'Elbow flexion',
      parameters: {
        ...liveProtocol.parameters,
        exercise_type: 'elbow_flexion',
        side: 'left',
      },
    };
    const view = toProtocolView(protocol, elbow);
    expect(view.exercise_type).toBe('elbow_flexion');
    expect(view.measured_joint).toBe('elbow');
    expect(view.camera_view).toBe('side');
  });

  it('loads protocols and enriches them from the catalog', async () => {
    vi.mocked(api.getExercises).mockResolvedValue([elbow]);
    vi.mocked(api.myProtocols).mockResolvedValue([
      {
        ...liveProtocol,
        protocol_name: 'Elbow flexion',
        parameters: {
          ...liveProtocol.parameters,
          exercise_type: 'elbow_flexion',
          side: 'left',
        },
      },
    ]);
    const result = await loadProtocols();
    expect(result.source).toBe('live');
    expect(result.data[0].measured_joint).toBe('elbow');
  });
});

describe('toProtocolView', () => {
  it('derives approval from approved_at and active, not a non-existent field', () => {
    // The backend never sends `approved`; reading it directly filtered every
    // real protocol out of the patient home screen.
    expect(toProtocolView(liveProtocol).approved).toBe(true);
    expect(toProtocolView({ ...liveProtocol, approved_at: null }).approved).toBe(false);
    expect(toProtocolView({ ...liveProtocol, active: false }).approved).toBe(false);
  });

  it('reads the flat parameter keys the backend validates', () => {
    const view = toProtocolView(liveProtocol);
    expect(view.name).toBe('Seated knee extension');
    expect(view.side).toBe('right');
    expect(view.target_reps).toBe(8);
    expect(view.target_angle_min_deg).toBe(110);
    expect(view.target_angle_max_deg).toBe(125);
    expect(view.hold_duration_seconds).toBe(0.4);
    expect(view.camera_view).toBe('side');
  });

  it('leaves clinician-set fields undefined rather than inventing them', () => {
    const view = toProtocolView({ ...liveProtocol, parameters: {} });
    expect(view.target_reps).toBeUndefined();
    expect(view.target_angle_max_deg).toBeUndefined();
    expect(view.side).toBeUndefined();
    expect(view.instructions).toBeUndefined();
    expect(view.stop_instructions).toBeUndefined();
  });
});
