import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from './api';
import { demoSessionDetail } from './mocks/fixtures';
import type { DemoProtocol, Protocol, SessionSummary, SummaryPayload } from '../types';

vi.mock('./api', async () => {
  const actual = await vi.importActual<typeof import('./api')>('./api');
  return {
    ...actual,
    api: {
      me: vi.fn(),
      progress: vi.fn(),
      getSession: vi.fn(),
      createSummary: vi.fn(),
      createProtocol: vi.fn(),
      updateProtocol: vi.fn(),
    },
  };
});

import { api } from './api';
import {
  isFixtureModel,
  isUuid,
  loadProgress,
  loadSession,
  loadSessions,
  loadSummary,
  saveProtocolVersion,
  toProtocolParameters,
  toSessionRecord,
} from './data';

const PATIENT_ID = '00000000-0000-0000-0000-000000000001';
const SESSION_ID = '00000000-0000-0000-0000-000000000123';
const PROTOCOL_ID = '00000000-0000-0000-0000-000000000456';

function backendSession(overrides: Partial<SessionSummary> = {}): SessionSummary {
  return {
    session_id: SESSION_ID,
    protocol_id: PROTOCOL_ID,
    protocol_version: 2,
    model_version: 'movenet-singlepose-lightning',
    keypoint_mapping_version: 'rehabloop-movenet-knee-map-1.0',
    analytics_version: 'knee-extension-engine-0.1.0',
    status: 'completed',
    metrics: {
      completed_reps: 6,
      target_reps: 8,
      projected_knee_angle_min_deg: 71.2,
      projected_knee_angle_max_deg: 118.4,
      projected_range_deg: 47.2,
      target_range_hit_count: 5,
      median_rep_duration_seconds: 4.8,
      usable_frame_pct: 89.5,
    },
    quality_flags: ['CAMERA_SIDE_VIEW_ASSUMED'],
    raw_video_stored: false,
    persisted: true,
    ...overrides,
  };
}

const summary: SummaryPayload = {
  headline: 'Session measurements recorded',
  what_was_measured: 'Projected knee movement.',
  observed_values: ['6 of 8 configured repetitions were counted.'],
  data_quality_note: '89.5% of sampled frames met the quality checks.',
  clinician_review_note: 'The assigned physiotherapist can review this session.',
};

beforeEach(() => {
  vi.resetAllMocks();
});

describe('loadProgress', () => {
  it('maps backend items to display records and never invents a date', async () => {
    vi.mocked(api.progress).mockResolvedValue({
      patient_id: PATIENT_ID,
      sessions: [backendSession()],
      persisted: true,
    });

    const result = await loadProgress(PATIENT_ID);

    expect(result.source).toBe('live');
    expect(result.data).toHaveLength(1);
    const [record] = result.data;
    expect(record.id).toBe(SESSION_ID);
    expect(record.completed_reps).toBe(6);
    expect(record.usable_frame_pct).toBe(89.5);
    expect(record.projected_range_deg).toBe(47.2);
    expect(record.quality_flags).toEqual(['CAMERA_SIDE_VIEW_ASSUMED']);
    expect(record.started_at).toBeUndefined();
  });

  it('keeps the start time once the backend supplies one', () => {
    expect(toSessionRecord(backendSession({ started_at: '2026-11-24T09:15:00Z' })).started_at).toBe(
      '2026-11-24T09:15:00Z',
    );
    expect(toSessionRecord(backendSession({ started_at: null })).started_at).toBeUndefined();
  });

  it('keeps a missing metric missing instead of turning it into zero', () => {
    const record = toSessionRecord(
      backendSession({ metrics: {} as SessionSummary['metrics'], quality_flags: [] }),
    );
    expect(record.completed_reps).toBeUndefined();
    expect(record.usable_frame_pct).toBeUndefined();
  });

  it('answers a fixture patient id with labelled fixtures, not an error', async () => {
    // Fixture ids are not UUIDs, so the route rejects them as malformed.
    vi.mocked(api.progress).mockRejectedValue(
      new ApiError(422, { detail: 'Invalid request payload', code: 'VALIDATION_ERROR' }),
    );

    const result = await loadProgress('patient-demo-1');

    expect(result.source).toBe('simulated');
    expect(result.data.length).toBeGreaterThan(0);
  });

  it('rethrows a refusal rather than masking it with fixtures', async () => {
    vi.mocked(api.progress).mockRejectedValue(
      new ApiError(403, { detail: 'Not assigned', code: 'FORBIDDEN' }),
    );
    await expect(loadProgress(PATIENT_ID)).rejects.toBeInstanceOf(ApiError);
  });

  it('does not show a malformed payload as live data', async () => {
    // Same rule as loadProtocols: anything that is not a usable live answer
    // is shown as the labelled fixture, never as a real record.
    vi.mocked(api.progress).mockResolvedValue({ nope: true } as never);
    const result = await loadProgress(PATIENT_ID);
    expect(result.source).toBe('simulated');
  });
});

describe('loadSessions (patient history)', () => {
  it("loads the signed-in patient's own progress", async () => {
    vi.mocked(api.me).mockResolvedValue({ id: PATIENT_ID, role: 'patient', display_name: 'P' });
    vi.mocked(api.progress).mockResolvedValue({
      patient_id: PATIENT_ID,
      sessions: [backendSession()],
    });

    const result = await loadSessions();

    expect(api.progress).toHaveBeenCalledWith(PATIENT_ID);
    expect(result.source).toBe('live');
  });

  it('stays on labelled fixtures when the backend is unreachable', async () => {
    vi.mocked(api.me).mockRejectedValue(new TypeError('Failed to fetch'));

    const result = await loadSessions();

    expect(api.progress).not.toHaveBeenCalled();
    expect(result.source).toBe('simulated');
  });

  it('does not request another account’s history for a clinician identity', async () => {
    vi.mocked(api.me).mockResolvedValue({ id: PATIENT_ID, role: 'clinician', display_name: 'C' });

    const result = await loadSessions();

    expect(api.progress).not.toHaveBeenCalled();
    expect(result.source).toBe('simulated');
  });
});

describe('session provenance', () => {
  it('recognises the backend fixture model prefix', () => {
    expect(isFixtureModel('fixture-simulated')).toBe(true);
    expect(isFixtureModel('movenet-singlepose-lightning')).toBe(false);
    expect(isFixtureModel(undefined)).toBe(false);
  });

  it('keeps SIMULATED on fixture inference that arrives over a live connection', async () => {
    vi.mocked(api.getSession).mockResolvedValue(
      backendSession({ model_version: 'fixture-simulated' }),
    );

    const result = await loadSession(SESSION_ID);

    expect(result.source).toBe('simulated');
    expect(result.data.simulated).toBe(true);
  });

  it('treats a real model session as live', async () => {
    vi.mocked(api.getSession).mockResolvedValue(backendSession());
    const result = await loadSession(SESSION_ID);
    expect(result.source).toBe('live');
    expect(result.data.simulated).toBeUndefined();
  });
});

describe('summary provenance', () => {
  const liveSession = { ...demoSessionDetail, simulated: undefined, model_version: 'movenet' };

  it('flags the backend template as a fallback even though the call succeeded', async () => {
    vi.mocked(api.createSummary).mockResolvedValue({
      ...summary,
      source: 'deterministic_fallback',
      model_id: null,
    });

    const result = await loadSummary(liveSession);

    expect(result.fallback).toBe(true);
    expect(result.reason).toBeTruthy();
    expect(result.reason).not.toMatch(/deterministic_fallback/);
  });

  it('does not call a model summary a fallback', async () => {
    vi.mocked(api.createSummary).mockResolvedValue({
      ...summary,
      source: 'nvidia',
      model_id: 'some-model',
    });

    const result = await loadSummary(liveSession);

    expect(result.fallback).toBe(false);
    expect(result.source).toBe('live');
  });

  it('keeps a summary of fixture inference labelled simulated', async () => {
    vi.mocked(api.createSummary).mockResolvedValue({ ...summary, source: 'nvidia' });

    const result = await loadSummary({ ...liveSession, model_version: 'fixture-simulated' });

    expect(result.source).toBe('simulated');
  });
});

describe('protocol saving', () => {
  const draft: DemoProtocol = {
    id: 'protocol-demo-1',
    name: 'Seated knee extension',
    side: 'right',
    target_reps: 8,
    target_angle_min_deg: 110,
    target_angle_max_deg: 125,
    rest_angle_min_deg: 70,
    rest_angle_max_deg: 80,
    hold_duration_seconds: 0.4,
    camera_view: 'side',
    version: 1,
    approved: true,
  };

  const saved: Protocol = {
    id: PROTOCOL_ID,
    patient_id: PATIENT_ID,
    clinician_id: '00000000-0000-0000-0000-000000000002',
    protocol_name: 'Seated knee extension',
    version: 2,
    parameters: { side: 'right', target_reps: 8, target_min_deg: 110, target_max_deg: 125 },
    approved_at: '2026-11-24T12:05:27Z',
    active: true,
    persisted: false,
  };

  it('writes the flat parameter keys the backend validates', () => {
    expect(toProtocolParameters(draft)).toEqual({
      side: 'right',
      rest_min_deg: 70,
      rest_max_deg: 80,
      target_reps: 8,
      target_min_deg: 110,
      target_max_deg: 125,
      hold_ms: 400,
      camera: 'side',
    });
  });

  it('omits what was not entered so the server names the missing field', () => {
    const params = toProtocolParameters({
      ...draft,
      rest_angle_min_deg: undefined,
      rest_angle_max_deg: undefined,
    });
    expect(params).not.toHaveProperty('rest_min_deg');
    expect(params).not.toHaveProperty('rest_max_deg');
  });

  it('creates a protocol for a fixture-id draft and reports in-memory storage honestly', async () => {
    vi.mocked(api.createProtocol).mockResolvedValue(saved);

    const result = await saveProtocolVersion({ patientId: PATIENT_ID, draft });

    expect(api.createProtocol).toHaveBeenCalledWith(
      expect.objectContaining({ patient_id: PATIENT_ID, protocol_name: 'Seated knee extension' }),
    );
    expect(api.updateProtocol).not.toHaveBeenCalled();
    expect(result.persisted).toBe(false);
    expect(result.protocol.version).toBe(2);
  });

  it('creates a new version of an existing protocol for a real protocol id', async () => {
    vi.mocked(api.updateProtocol).mockResolvedValue({ ...saved, persisted: true });

    const result = await saveProtocolVersion({
      patientId: PATIENT_ID,
      draft: { ...draft, id: PROTOCOL_ID },
    });

    expect(api.updateProtocol).toHaveBeenCalledWith(PROTOCOL_ID, expect.any(Object));
    expect(api.createProtocol).not.toHaveBeenCalled();
    expect(result.persisted).toBe(true);
  });

  it('lets server validation errors reach the caller', async () => {
    vi.mocked(api.createProtocol).mockRejectedValue(
      new ApiError(422, { detail: 'Clinician protocol is missing required fields: rest_min_deg' }),
    );
    await expect(saveProtocolVersion({ patientId: PATIENT_ID, draft })).rejects.toThrow(
      /rest_min_deg/,
    );
  });
});

describe('isUuid', () => {
  it('separates real ids from fixture ids', () => {
    expect(isUuid(PATIENT_ID)).toBe(true);
    expect(isUuid('patient-demo-1')).toBe(false);
    expect(isUuid('')).toBe(false);
  });
});
