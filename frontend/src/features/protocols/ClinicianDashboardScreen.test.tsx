import { fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DemoContext, type DemoState } from '../../app/demoStore';
import type { DemoProtocol, Exercise, FollowUpOverview, FollowUpPatient } from '../../types';

vi.mock('@/lib/data', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/data')>()),
  loadAssignedPatients: vi.fn(),
  loadExercises: vi.fn(),
  loadFollowUpOverview: vi.fn(),
  loadPatientProtocol: vi.fn(),
  loadProgress: vi.fn(),
  loadSharedRecords: vi.fn(),
  saveProtocolVersion: vi.fn(),
}));

import {
  loadAssignedPatients,
  loadExercises,
  loadFollowUpOverview,
  loadPatientProtocol,
  loadProgress,
  loadSharedRecords,
  saveProtocolVersion,
} from '@/lib/data';
import { ClinicianDashboardScreen } from './ClinicianDashboardScreen';

const PATIENT_A = '00000000-0000-0000-0000-00000000000a';
const PATIENT_B = '00000000-0000-0000-0000-00000000000b';
const PATIENT_C = '00000000-0000-0000-0000-00000000000c';
const PATIENT_D = '00000000-0000-0000-0000-00000000000d';

const demoState: DemoState = {
  role: 'clinician',
  setRole: () => {},
  consentGiven: false,
  setConsentGiven: () => {},
  cameraMode: 'review',
  setCameraMode: () => {},
  selectedProtocolId: 'protocol-demo-1',
  setSelectedProtocolId: () => {},
  sessionId: '',
  setSessionId: () => {},
};

function row(
  over: Partial<FollowUpPatient> & Pick<FollowUpPatient, 'patient_id'>,
): FollowUpPatient {
  return {
    display_name: null,
    completed_session_count: 0,
    last_completed_session: null,
    days_since_last_session: null,
    active_protocol: null,
    follow_up_status: 'no_sessions_recorded',
    ...over,
  };
}

const activeProtocol = {
  protocol_id: '00000000-0000-0000-0000-000000000101',
  protocol_name: 'Seated knee extension',
  version: 2,
  approved_at: '2026-11-01T10:00:00Z',
  follow_up_interval_days: 7,
};

const overview: FollowUpOverview = {
  clinician_id: '00000000-0000-0000-0000-000000000002',
  generated_at: '2026-11-29T08:00:00Z',
  persisted: true,
  patients: [
    row({
      patient_id: PATIENT_A,
      display_name: 'Alex Live',
      completed_session_count: 3,
      last_completed_session: {
        session_id: '00000000-0000-0000-0000-000000000301',
        started_at: '2026-11-15T09:00:00Z',
        protocol_id: activeProtocol.protocol_id,
        protocol_version: 2,
        quality_flags: [],
      },
      days_since_last_session: 14,
      active_protocol: activeProtocol,
      follow_up_status: 'overdue',
    }),
    row({ patient_id: PATIENT_B, display_name: 'Blair Live' }),
    row({
      patient_id: PATIENT_C,
      display_name: 'Casey Live',
      completed_session_count: 1,
      last_completed_session: {
        session_id: '00000000-0000-0000-0000-000000000302',
        started_at: '2026-11-28T09:00:00Z',
        protocol_id: activeProtocol.protocol_id,
        protocol_version: 1,
        quality_flags: [],
      },
      days_since_last_session: 1,
      active_protocol: { ...activeProtocol, follow_up_interval_days: null },
      follow_up_status: 'no_interval_set',
    }),
    row({
      patient_id: PATIENT_D,
      display_name: 'Dana Live',
      completed_session_count: 2,
      last_completed_session: {
        session_id: '00000000-0000-0000-0000-000000000303',
        started_at: '2026-11-27T09:00:00Z',
        protocol_id: activeProtocol.protocol_id,
        protocol_version: 2,
        quality_flags: [],
      },
      days_since_last_session: 2,
      active_protocol: activeProtocol,
      follow_up_status: 'within_interval',
    }),
  ],
};

/** The selected live patient's real protocol, as the editor should load it. */
const LIVE_PROTOCOL: DemoProtocol = {
  id: '00000000-0000-0000-0000-000000000101',
  name: 'Seated knee extension',
  version: 2,
  approved: true,
  side: 'right',
  camera_view: 'side',
  target_reps: 12,
  target_angle_min_deg: 105,
  target_angle_max_deg: 121,
  rest_angle_min_deg: 66,
  rest_angle_max_deg: 77,
  hold_duration_seconds: 0.5,
};

function renderDashboard() {
  render(
    <MemoryRouter>
      <DemoContext.Provider value={demoState}>
        <ClinicianDashboardScreen />
      </DemoContext.Provider>
    </MemoryRouter>,
  );
}

function mockLive() {
  vi.mocked(loadAssignedPatients).mockResolvedValue({
    data: overview.patients.map((p) => ({
      patient_id: p.patient_id,
      display_name: p.display_name,
    })),
    source: 'live',
  });
  vi.mocked(loadFollowUpOverview).mockResolvedValue({ data: overview, source: 'live' });
  vi.mocked(loadProgress).mockResolvedValue({ data: [], source: 'live' });
  vi.mocked(loadPatientProtocol).mockResolvedValue({ data: LIVE_PROTOCOL, source: 'live' });
}

const CATALOG: Exercise[] = [
  {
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
  },
  {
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
    cue_ids: ['start_position'],
    mapping_version: 'rehabloop-multi-map-1.0',
    movenet_mapping_version: 'rehabloop-movenet-multi-map-1.0',
    analytics_version: 'elbow-flexion-engine-0.1.0',
    enabled: true,
  },
];

beforeEach(() => {
  vi.resetAllMocks();
  // Tests that build their own mocks still need the editor's protocol load to resolve.
  vi.mocked(loadPatientProtocol).mockResolvedValue({ data: null, source: 'simulated' });
  vi.mocked(loadSharedRecords).mockResolvedValue({ data: [], source: 'live' });
  // The editor resolves the exercise (and its band direction) from the catalog;
  // without it every save is blocked as "not in the catalog".
  vi.mocked(loadExercises).mockResolvedValue({ data: CATALOG, source: 'live' });
});

describe('ClinicianDashboardScreen — assigned patients and follow-up', () => {
  it('lists the live assigned patients and selects the first one', async () => {
    mockLive();
    renderDashboard();

    const list = await screen.findByRole('region', { name: 'Assigned patients' });
    expect(within(list).getByRole('button', { name: /Alex Live \(selected\)/ })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    expect(within(list).getByRole('button', { name: /Blair Live/ })).toBeInTheDocument();
    expect(within(list).getByText('4 records')).toBeInTheDocument();
    await vi.waitFor(() => expect(loadProgress).toHaveBeenCalledWith(PATIENT_A));
    // Live data: no SIMULATED badge anywhere on the page.
    expect(screen.queryByText('SIMULATED')).not.toBeInTheDocument();

    fireEvent.click(within(list).getByRole('button', { name: /Blair Live/ }));
    await vi.waitFor(() => expect(loadProgress).toHaveBeenLastCalledWith(PATIENT_B));
  });

  it('shows one follow-up row per patient with plain schedule wording and links', async () => {
    mockLive();
    renderDashboard();

    const panel = await screen.findByRole('region', { name: 'Follow-up' });
    const table = await within(panel).findByRole('table');
    const rows = within(table).getAllByRole('row').slice(1);
    expect(rows).toHaveLength(4);

    const [alex, blair, casey, dana] = rows;
    expect(within(alex).getByText('Alex Live')).toBeInTheDocument();
    expect(within(alex).getByText('No session within the set interval')).toBeInTheDocument();
    expect(within(alex).getByText('3')).toBeInTheDocument();
    expect(within(alex).getByText('2026-11-15')).toBeInTheDocument();
    expect(within(alex).getByText('14 days')).toBeInTheDocument();
    expect(within(alex).getByText('7 days')).toBeInTheDocument();
    expect(within(alex).getByRole('link', { name: /follow-up record/i })).toHaveAttribute(
      'href',
      `/follow-up/${PATIENT_A}`,
    );

    expect(within(blair).getByText('No sessions recorded yet')).toBeInTheDocument();
    expect(within(blair).getByText('None recorded')).toBeInTheDocument();
    expect(within(blair).getByText('Not available')).toBeInTheDocument();
    expect(within(casey).getByText('No follow-up interval set')).toBeInTheDocument();
    expect(within(casey).getByText('1 day')).toBeInTheDocument();
    expect(within(casey).getByText('Not set')).toBeInTheDocument();
    expect(within(dana).getByText('Within the set interval')).toBeInTheDocument();

    // A missed interval is a schedule note, never styled or worded as an alarm.
    for (const status of [
      'No session within the set interval',
      'No sessions recorded yet',
      'No follow-up interval set',
      'Within the set interval',
    ]) {
      expect(within(table).getByText(status).className).not.toMatch(/danger|destructive|warning/);
    }
    expect(within(panel).queryByText(/overdue|risk|alert|danger|improv|recover|progress/i)).toBe(
      null,
    );
  });

  it('labels demo data as simulated', async () => {
    vi.mocked(loadAssignedPatients).mockResolvedValue({
      data: [{ patient_id: 'patient-demo-1', display_name: 'Demo patient A' }],
      source: 'simulated',
    });
    vi.mocked(loadFollowUpOverview).mockResolvedValue({
      data: {
        ...overview,
        persisted: false,
        patients: [row({ patient_id: 'patient-demo-1', display_name: 'Demo patient A' })],
      },
      source: 'simulated',
    });
    vi.mocked(loadProgress).mockResolvedValue({ data: [], source: 'simulated' });
    renderDashboard();

    const panel = await screen.findByRole('region', { name: 'Follow-up' });
    expect(await within(panel).findByText('SIMULATED')).toBeInTheDocument();
    expect(screen.getAllByText('SIMULATED').length).toBeGreaterThan(1);
  });

  it('shows empty and error states', async () => {
    vi.mocked(loadAssignedPatients).mockResolvedValue({ data: [], source: 'live' });
    vi.mocked(loadFollowUpOverview).mockRejectedValue(new Error('Forbidden'));
    vi.mocked(loadProgress).mockResolvedValue({ data: [], source: 'live' });
    renderDashboard();

    expect(await screen.findByText('No assigned patients')).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Follow-up' })).not.toBeInTheDocument();
  });

  it('reports a follow-up overview failure without hiding the patient list', async () => {
    mockLive();
    vi.mocked(loadFollowUpOverview).mockRejectedValue(new Error('Server unavailable'));
    renderDashboard();

    expect(await screen.findByText('Could not load the follow-up overview')).toBeInTheDocument();
    expect(screen.getByText('Server unavailable')).toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'Assigned patients' })).toBeInTheDocument();
  });
});

describe('ClinicianDashboardScreen — follow-up interval field', () => {
  async function openEditor() {
    mockLive();
    vi.mocked(saveProtocolVersion).mockImplementation(async ({ draft }) => ({
      protocol: { ...draft, version: draft.version + 1 },
      persisted: true,
    }));
    renderDashboard();
    // Wait until the patient's real protocol has replaced the initial draft.
    await screen.findByDisplayValue('12');
    return screen.findByRole('spinbutton', { name: /follow-up interval \(days, optional\)/i });
  }

  function confirmAndSave() {
    fireEvent.click(screen.getByRole('checkbox', { name: /i confirm this protocol change/i }));
    fireEvent.click(screen.getByRole('button', { name: /save as new version/i }));
  }

  it('leaves the interval out of the draft when it is empty', async () => {
    const field = await openEditor();
    expect(field).toHaveValue(null);
    expect(screen.getByText(/creates a new protocol version/i)).toBeInTheDocument();

    confirmAndSave();

    await vi.waitFor(() => expect(saveProtocolVersion).toHaveBeenCalled());
    const { draft } = vi.mocked(saveProtocolVersion).mock.calls[0][0];
    expect(draft.follow_up_interval_days).toBeUndefined();
  });

  it('sends a whole-number interval when one is entered', async () => {
    const field = await openEditor();
    fireEvent.change(field, { target: { value: '14' } });
    expect(
      screen.getByText('Follow-up interval', { selector: 'dt' }).nextElementSibling,
    ).toHaveTextContent('14 days');

    confirmAndSave();

    await vi.waitFor(() => expect(saveProtocolVersion).toHaveBeenCalled());
    expect(vi.mocked(saveProtocolVersion).mock.calls[0][0]).toMatchObject({
      patientId: PATIENT_A,
      draft: { follow_up_interval_days: 14 },
    });
  });

  it('blocks saving an interval outside 1–365 whole days', async () => {
    const field = await openEditor();
    fireEvent.change(field, { target: { value: '400' } });
    fireEvent.click(screen.getByRole('checkbox', { name: /i confirm this protocol change/i }));

    expect(screen.getByText(/whole number of days from 1 to 365/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /save as new version/i })).toBeDisabled();

    fireEvent.change(field, { target: { value: '' } });
    expect(screen.getByRole('button', { name: /save as new version/i })).toBeEnabled();
  });
});

describe('ClinicianDashboardScreen — protocol editor uses the real protocol', () => {
  function confirmAndSave() {
    fireEvent.click(screen.getByRole('checkbox', { name: /i confirm this protocol change/i }));
    fireEvent.click(screen.getByRole('button', { name: /save as new version/i }));
  }

  it("loads the selected patient's protocol and saves a new version of it", async () => {
    mockLive();
    vi.mocked(saveProtocolVersion).mockImplementation(async ({ draft }) => ({
      protocol: { ...draft, version: draft.version + 1 },
      persisted: true,
    }));
    renderDashboard();

    expect(await screen.findByDisplayValue('12')).toBeInTheDocument();
    expect(screen.getByDisplayValue('105')).toBeInTheDocument();
    expect(loadPatientProtocol).toHaveBeenCalledWith(PATIENT_A);

    confirmAndSave();
    await vi.waitFor(() => expect(saveProtocolVersion).toHaveBeenCalled());
    const { draft, patientId } = vi.mocked(saveProtocolVersion).mock.calls[0][0];
    expect(patientId).toBe(PATIENT_A);
    // A version of the patient's real protocol, with their values, never demo ones.
    // The legacy row carries no exercise_type; the editor resolves it from the
    // catalog (backend default knee_extension) so the save keeps the exercise.
    expect(draft).toMatchObject({
      id: LIVE_PROTOCOL.id,
      target_reps: 12,
      rest_angle_min_deg: 66,
      exercise_type: 'knee_extension',
    });
  });

  it('starts an empty draft for a live patient with no protocol', async () => {
    mockLive();
    vi.mocked(loadPatientProtocol).mockResolvedValue({ data: null, source: 'live' });
    renderDashboard();

    const reps = await screen.findByRole('spinbutton', { name: /target repetitions/i });
    await vi.waitFor(() => expect(reps).toHaveValue(null));
  });
});
