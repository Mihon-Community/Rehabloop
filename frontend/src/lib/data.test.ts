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
import {
  bandRangeLabels,
  emptyProtocolDraft,
  filterEnabledExercises,
  loadProtocols,
  loadSession,
  newProtocolDraft,
  protocolDraftProblem,
  resolveProtocolExercise,
  toAngleTrace,
  toProtocolParameters,
  toProtocolView,
  withCatalogDefaults,
  withExercise,
} from './data';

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

describe('toAngleTrace', () => {
  it('maps stored backend samples and engine states onto the replay shape', () => {
    const trace = toAngleTrace({
      angle_trace: [
        { timestamp_ms: 0, angle_deg: 72.5, rep_count: 0, state: 'REST', usable: true },
        { timestamp_ms: 200, angle_deg: 118.25, rep_count: 1, state: 'TARGET_HOLD', usable: true },
        { timestamp_ms: 400, angle_deg: null, rep_count: 1, state: 'INVALID', usable: false },
        { timestamp_ms: 'bad', angle_deg: 90, rep_count: 1, state: 'EXTENDING', usable: true },
        'garbage',
      ],
    });
    expect(trace).toEqual([
      { timestamp_ms: 0, angle_deg: 72.5, usable: true, rep_count: 0, state: 'REST' },
      { timestamp_ms: 200, angle_deg: 118.25, usable: true, rep_count: 1, state: 'EXTENDING' },
      { timestamp_ms: 400, angle_deg: null, usable: false, rep_count: 1, state: 'REST' },
    ]);
  });

  it('returns an empty trace when the backend stored none', () => {
    expect(toAngleTrace({ completed_reps: 8 })).toEqual([]);
    expect(toAngleTrace(null)).toEqual([]);
    expect(toAngleTrace(undefined)).toEqual([]);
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

describe('protocol editor catalog helpers', () => {
  const knee: Exercise = {
    id: 'knee_extension',
    name: 'Seated knee extension',
    measured_joint: 'knee',
    landmarks: {
      left: ['selected_hip', 'selected_knee', 'selected_ankle'],
      right: ['selected_hip', 'selected_knee', 'selected_ankle'],
    },
    camera_view: 'side',
    direction: 'opens',
    visibility: 'leg',
    cue_ids: ['start_position'],
    mapping_version: 'rehabloop-knee-map-1.0',
    movenet_mapping_version: 'rehabloop-movenet-knee-map-1.0',
    analytics_version: 'knee-extension-engine-0.1.0',
    enabled: true,
  };

  const elbow: Exercise = {
    ...knee,
    id: 'elbow_flexion',
    name: 'Elbow flexion',
    measured_joint: 'elbow',
    camera_view: 'side',
    direction: 'closes',
  };

  const shoulder: Exercise = {
    ...knee,
    id: 'shoulder_abduction',
    name: 'Shoulder abduction',
    measured_joint: 'shoulder',
    camera_view: 'front',
    direction: 'opens',
  };

  const disabled: Exercise = {
    ...elbow,
    id: 'retired_flexion',
    name: 'Retired flexion',
    enabled: false,
  };

  const catalog = [knee, elbow, shoulder, disabled];

  it('filters disabled exercises out of the editor choices', () => {
    expect(filterEnabledExercises(catalog).map((e) => e.id)).toEqual([
      'knee_extension',
      'elbow_flexion',
      'shoulder_abduction',
    ]);
    expect(filterEnabledExercises([disabled])).toEqual([]);
  });

  it('newProtocolDraft defaults the name, side and camera from the exercise', () => {
    expect(newProtocolDraft(knee)).toMatchObject({
      id: 'new-protocol',
      name: 'Seated knee extension',
      side: 'left',
      camera_view: 'side',
      exercise_type: 'knee_extension',
      measured_joint: 'knee',
      version: 0,
    });
    expect(newProtocolDraft(shoulder, 'right')).toMatchObject({
      name: 'Shoulder abduction',
      side: 'right',
      camera_view: 'front',
      exercise_type: 'shoulder_abduction',
    });
  });

  it('withExercise rebinds the name, camera and exercise but keeps entered bands', () => {
    const draft = {
      ...newProtocolDraft(knee, 'left'),
      target_reps: 8,
      rest_angle_min_deg: 66,
      rest_angle_max_deg: 77,
    };
    const next = withExercise(draft, elbow);
    expect(next).toMatchObject({
      exercise_type: 'elbow_flexion',
      measured_joint: 'elbow',
      camera_view: 'side',
      name: 'Elbow flexion',
      target_reps: 8,
      rest_angle_min_deg: 66,
    });
  });

  it('toProtocolParameters sends exercise_type and side for a new protocol', () => {
    expect(toProtocolParameters(newProtocolDraft(knee, 'left'))).toEqual({
      exercise_type: 'knee_extension',
      side: 'left',
      camera: 'side',
    });
  });

  it('toProtocolParameters keeps unknown current keys and overrides known ones', () => {
    const params = toProtocolParameters(
      {
        ...newProtocolDraft(elbow, 'right'),
        target_reps: 10,
        rest_angle_min_deg: 150,
        rest_angle_max_deg: 165,
        target_angle_min_deg: 30,
        target_angle_max_deg: 120,
        hold_duration_seconds: 0.5,
      },
      { dwell_ms: 250, minimum_rep_ms: 800, side: 'left', exercise_type: 'knee_extension' },
    );

    expect(params).toMatchObject({
      exercise_type: 'elbow_flexion',
      side: 'right',
      dwell_ms: 250,
      minimum_rep_ms: 800,
      hold_ms: 500,
    });
    expect(params.target_min_deg).toBe(30);
  });

  it('protocolDraftProblem accepts a valid opening band pair', () => {
    expect(
      protocolDraftProblem(
        {
          ...newProtocolDraft(knee, 'left'),
          target_reps: 8,
          target_angle_min_deg: 105,
          target_angle_max_deg: 121,
          rest_angle_min_deg: 66,
          rest_angle_max_deg: 77,
        },
        catalog,
      ),
    ).toBeNull();
  });

  it('protocolDraftProblem rejects an opening pair that starts below the rest range', () => {
    expect(
      protocolDraftProblem(
        {
          ...newProtocolDraft(knee, 'left'),
          target_reps: 8,
          target_angle_min_deg: 50,
          target_angle_max_deg: 70,
          rest_angle_min_deg: 66,
          rest_angle_max_deg: 77,
        },
        catalog,
      ),
    ).toBe('For this opening exercise, the target range must start above the rest range.');
  });

  it('protocolDraftProblem rejects a closing pair that ends above the rest range', () => {
    expect(
      protocolDraftProblem(
        {
          ...newProtocolDraft(elbow, 'left'),
          target_reps: 8,
          target_angle_min_deg: 40,
          target_angle_max_deg: 60,
          rest_angle_min_deg: 20,
          rest_angle_max_deg: 30,
        },
        catalog,
      ),
    ).toBe('For this closing exercise, the target range must end below the rest range.');
  });

  it('protocolDraftProblem accepts a valid closing band pair', () => {
    expect(
      protocolDraftProblem(
        {
          ...newProtocolDraft(elbow, 'left'),
          target_reps: 8,
          target_angle_min_deg: 30,
          target_angle_max_deg: 120,
          rest_angle_min_deg: 150,
          rest_angle_max_deg: 165,
        },
        catalog,
      ),
    ).toBeNull();
  });

  it('protocolDraftProblem requires an exercise, side and every band', () => {
    expect(
      protocolDraftProblem(
        { id: 'new-protocol', name: 'New protocol', version: 0, approved: false },
        catalog,
      ),
    ).toBe('Choose an enabled exercise for this protocol.');
    expect(
      protocolDraftProblem({ ...newProtocolDraft(knee, 'left'), side: undefined }, catalog),
    ).toBe('Choose the target side (left or right).');
    expect(
      protocolDraftProblem({ ...newProtocolDraft(knee, 'left'), target_reps: undefined }, catalog),
    ).toBe('Enter the target repetitions.');
    expect(
      protocolDraftProblem(
        {
          ...newProtocolDraft(knee, 'left'),
          target_reps: 8,
          target_angle_min_deg: 110,
          target_angle_max_deg: 125,
        },
        catalog,
      ),
    ).toBe('Enter both the rest range minimum and maximum.');
  });

  it('resolves a legacy edit without exercise_type to the backend knee default', () => {
    expect(
      resolveProtocolExercise(
        {
          id: '00000000-0000-0000-0000-000000000101',
          name: 'Old knee',
          version: 2,
          approved: true,
        },
        catalog,
      ),
    ).toBe(knee);
    expect(
      resolveProtocolExercise(
        { id: 'new-protocol', name: 'New protocol', version: 0, approved: false },
        catalog,
      ),
    ).toBeUndefined();
  });

  it('withCatalogDefaults fills a legacy edit without touching entered values', () => {
    const draft = {
      id: '00000000-0000-0000-0000-000000000101',
      name: 'Old knee',
      version: 2,
      approved: true,
      side: 'right' as const,
      target_reps: 8,
      rest_angle_min_deg: 66,
      rest_angle_max_deg: 77,
      target_angle_min_deg: 105,
      target_angle_max_deg: 121,
    };
    expect(withCatalogDefaults(draft, catalog)).toMatchObject({
      exercise_type: 'knee_extension',
      camera_view: 'side',
      measured_joint: 'knee',
      side: 'right',
      target_reps: 8,
    });
  });

  it('bandRangeLabels name the rest and target ranges per direction', () => {
    expect(bandRangeLabels('opens')).toMatchObject({
      restRangeLabel: 'Rest range — start (lower angles)',
      targetRangeLabel: 'Target range — full (higher angles)',
    });
    expect(bandRangeLabels('closes')).toMatchObject({
      restRangeLabel: 'Rest range — start (higher angles)',
      targetRangeLabel: 'Target range — full (lower angles)',
    });
  });

  it('emptyProtocolDraft is a blank new-protocol draft with no invented exercise', () => {
    expect(emptyProtocolDraft()).toEqual({
      id: 'new-protocol',
      name: 'New protocol',
      version: 0,
      approved: false,
    });
  });
});
