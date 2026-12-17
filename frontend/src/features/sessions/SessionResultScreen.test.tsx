import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ThemeProvider } from '../../app/ThemeProvider';
import { ApiError } from '../../lib/api';
import { demoSessionDetail, deterministicSummary } from '../../lib/mocks/fixtures';
import type { ReviewRecord, SessionDetail } from '../../types';
import { SessionResultScreen } from './SessionResultScreen';

vi.mock('../../lib/data', async (importOriginal) => ({
  // Keep the real pure helpers (isUuid, isFixtureModel); stub every loader.
  ...(await importOriginal<typeof import('../../lib/data')>()),
  loadSession: vi.fn(),
  loadSummary: vi.fn(),
  loadRepEvents: vi.fn(),
  loadReviewRecord: vi.fn(),
  loadReviewRecordMarkdown: vi.fn(),
}));

// The WebGL/canvas avatar is presentation-only and jsdom does not implement
// its rendering context. Keep these record-screen tests focused on the data UI.
vi.mock('../movement-replay/ReplayAvatar', () => ({ default: () => null }));

import {
  loadRepEvents,
  loadReviewRecord,
  loadReviewRecordMarkdown,
  loadSession,
  loadSummary,
} from '../../lib/data';

const LIVE_ID = '3f2b8c1e-5d4a-4b6f-9a7e-1c2d3e4f5a6b';

function liveSession(overrides: Partial<SessionDetail> = {}): SessionDetail {
  return {
    ...demoSessionDetail,
    session_id: LIVE_ID,
    model_version: 'movenet-singlepose-lightning',
    simulated: undefined,
    persisted: true,
    angle_trace: [],
    events: [],
    ...overrides,
  };
}

function renderResult() {
  render(
    <ThemeProvider>
      <MemoryRouter>
        <SessionResultScreen />
      </MemoryRouter>
    </ThemeProvider>,
  );
}

describe('session result report', () => {
  beforeEach(() => {
    vi.mocked(loadSession).mockResolvedValue({ data: demoSessionDetail, source: 'live' });
    vi.mocked(loadRepEvents).mockResolvedValue({ data: [], source: 'simulated' });
  });

  it('labels arm measurements with the measured joint instead of knee', async () => {
    const armSession = {
      ...demoSessionDetail,
      exercise_type: 'elbow_flexion',
      measured_joint: 'elbow',
      side: 'left' as const,
      metrics: {
        ...demoSessionDetail.metrics,
        projected_knee_angle_min_deg: 0,
        projected_knee_angle_max_deg: 0,
        projected_angle_min_deg: 65,
        projected_angle_max_deg: 180,
        projected_range_deg: 115,
      },
    };
    vi.mocked(loadSession).mockResolvedValue({ data: armSession, source: 'live' });
    vi.mocked(loadSummary).mockResolvedValue({
      data: deterministicSummary(armSession),
      source: 'live',
      fallback: false,
    });
    renderResult();

    expect(await screen.findByText('Projected elbow angle estimate — min')).toBeInTheDocument();
    expect(screen.getByText('Projected elbow angle estimate — max')).toBeInTheDocument();
    expect(screen.queryByText(/Projected knee angle estimate/)).not.toBeInTheDocument();
  });

  it('reports a refused explanation instead of loading forever', async () => {
    // Regression: a rejected summary used to reset state to "no summary yet",
    // which renders identically to a request still in flight, so the screen
    // showed "Preparing explanation…" indefinitely.
    vi.mocked(loadSummary).mockRejectedValue(
      new ApiError(409, {
        detail: 'Complete the session before requesting a summary',
        code: 'INVALID_STATE',
      }),
    );
    renderResult();

    expect(await screen.findByText(/no written report available/i)).toBeInTheDocument();
    expect(screen.getByText(/this session was never completed/i)).toBeInTheDocument();
    expect(screen.queryByText(/preparing written report/i)).not.toBeInTheDocument();
  });

  it('does not mark a backend template AI-written, and says when nothing was saved', async () => {
    vi.mocked(loadSession).mockResolvedValue({
      data: { ...demoSessionDetail, simulated: undefined, persisted: false },
      source: 'live',
    });
    vi.mocked(loadSummary).mockResolvedValue({
      data: {
        ...deterministicSummary(demoSessionDetail),
        source: 'deterministic_fallback',
        disclaimer: 'Explanatory text only; not clinical advice.',
        persisted: false,
      },
      source: 'live',
      fallback: true,
      reason: 'The language-model provider was not used for this summary',
    });
    renderResult();

    expect(await screen.findByRole('heading', { name: 'Session report' })).toBeInTheDocument();
    expect(await screen.findByText(/deterministic fallback used/i)).toBeInTheDocument();
    expect(screen.queryByText(/AI-written/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/AI-generated/i)).not.toBeInTheDocument();
    expect(screen.getByText(/explanatory text only; not clinical advice/i)).toBeInTheDocument();
    expect(screen.getAllByText(/was not saved/i).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/not saved — held in temporary memory/i).length).toBeGreaterThan(0);
  });

  it('marks only the overview paragraph AI-written when the backend says a model wrote it', async () => {
    vi.mocked(loadSession).mockResolvedValue({
      data: { ...demoSessionDetail, simulated: undefined, persisted: true },
      source: 'live',
    });
    vi.mocked(loadSummary).mockResolvedValue({
      data: { ...deterministicSummary(demoSessionDetail), source: 'nvidia', persisted: true },
      source: 'live',
      fallback: false,
    });
    renderResult();

    const badge = await screen.findByText('AI-written overview');
    // The label sits with the overview paragraph, not on the report heading.
    expect(screen.getByRole('heading', { name: 'Session report' })).not.toHaveTextContent(/AI/);
    expect(badge.parentElement).toHaveTextContent(/only this overview paragraph/i);
    expect(badge.parentElement?.nextElementSibling).toHaveTextContent(
      deterministicSummary(demoSessionDetail).what_was_measured,
    );
    expect(screen.getAllByText(/saved to the database/i).length).toBeGreaterThan(0);
  });

  it('renders the explanation when one is returned', async () => {
    vi.mocked(loadSummary).mockResolvedValue({
      data: deterministicSummary(demoSessionDetail),
      source: 'live',
      fallback: false,
    });
    renderResult();

    expect(
      await screen.findByText(deterministicSummary(demoSessionDetail).headline),
    ).toBeInTheDocument();
    expect(screen.queryByText(/no written report available/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/preparing written report/i)).not.toBeInTheDocument();
    // The measurement lines are their own list, separate from the overview.
    const list = screen.getByRole('heading', { name: 'Measurements' }).nextElementSibling;
    expect(list?.tagName).toBe('UL');
    expect(within(list as HTMLElement).getAllByRole('listitem')).toHaveLength(
      deterministicSummary(demoSessionDetail).observed_values.length,
    );
  });

  it('shows the structured movement-pattern verdict instead of the raw pattern line', async () => {
    vi.mocked(loadSummary).mockResolvedValue({
      data: {
        ...deterministicSummary(demoSessionDetail),
        observed_values: [
          '6 of 8 configured repetitions were counted.',
          'Shadow pattern check: 3 of 4 movement windows recorded during this session matched the shoulder abduction family. Median confidence of the matching windows: 0.80.',
        ],
        exercise_pattern: {
          pattern_class: 'shoulder_abduction_family',
          n_windows: 4,
          family_windows: 3,
          median_confidence: 0.8,
        },
      },
      source: 'live',
      fallback: false,
    });
    renderResult();

    expect(await screen.findByRole('heading', { name: 'Movement pattern' })).toBeInTheDocument();
    expect(screen.getByText(/3 of 4 analysed movement windows/)).toBeInTheDocument();
    expect(screen.getByText(/matched the shoulder abduction family/)).toBeInTheDocument();
    expect(
      screen.getByText(/Median confidence of the matching windows: 0\.80/),
    ).toBeInTheDocument();
    // The backend's own line is superseded by the structured section.
    expect(screen.queryByText(/Shadow pattern check:/)).not.toBeInTheDocument();
  });

  it('shows no movement-pattern section without a verdict', async () => {
    vi.mocked(loadSummary).mockResolvedValue({
      data: { ...deterministicSummary(demoSessionDetail), exercise_pattern: null },
      source: 'live',
      fallback: false,
    });
    renderResult();

    expect(await screen.findByRole('heading', { name: 'Measurements' })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Movement pattern' })).not.toBeInTheDocument();
  });

  it('shows the structured baseline table instead of the backend baseline lines', async () => {
    vi.mocked(loadSession).mockResolvedValue({
      data: {
        ...demoSessionDetail,
        exercise_type: 'knee_extension',
        measured_joint: 'knee',
      },
      source: 'live',
    });
    vi.mocked(loadSummary).mockResolvedValue({
      data: {
        ...deterministicSummary(demoSessionDetail),
        observed_values: [
          '6 of 8 configured repetitions were counted.',
          'Earlier comparable sessions recorded for this protocol (3 sessions):',
          'Repetitions counted: median 6 (middle half 5.5 to 6.5, recorded range 5 to 7, n=3).',
        ],
        baseline: {
          session_count: 3,
          protocol_id: 'protocol-1',
          protocol_version: 1,
          model_version: 'fixture-simulated',
          keypoint_mapping_version: 'fixture-map',
          analytics_version: 'analytics-1',
          metrics: {
            completed_reps: { n: 3, median: 6, q1: 5.5, q3: 6.5, minimum: 5, maximum: 7 },
            projected_angle_min_deg: {
              n: 3,
              median: 70.4,
              q1: 68,
              q3: 72.25,
              minimum: 65,
              maximum: 75,
            },
          },
        },
      },
      source: 'live',
      fallback: false,
    });
    renderResult();

    expect(
      await screen.findByRole('heading', { name: 'Earlier comparable sessions' }),
    ).toBeInTheDocument();
    expect(screen.getByText(/Recorded over 3 earlier comparable sessions/)).toBeInTheDocument();
    const repsRow = screen.getByRole('row', { name: /Repetitions counted/ });
    expect(repsRow).toHaveTextContent('5.5 to 6.5');
    expect(repsRow).toHaveTextContent('5 to 7');
    const angleRow = screen.getByRole('row', { name: /Lowest projected knee angle/ });
    expect(angleRow).toHaveTextContent('70.4 degrees');
    expect(angleRow).toHaveTextContent('72.3 degrees');
    // The backend's own baseline lines are superseded by the table.
    expect(
      screen.queryByText(/Earlier comparable sessions recorded for this protocol/),
    ).not.toBeInTheDocument();
    expect(screen.queryByText(/recorded range 5 to 7, n=3/)).not.toBeInTheDocument();
    // Ordinary measurement lines are unaffected.
    expect(screen.getByText('6 of 8 configured repetitions were counted.')).toBeInTheDocument();
  });

  it('shows no baseline section without a baseline', async () => {
    vi.mocked(loadSummary).mockResolvedValue({
      data: { ...deterministicSummary(demoSessionDetail), baseline: null },
      source: 'live',
      fallback: false,
    });
    renderResult();

    expect(await screen.findByRole('heading', { name: 'Session report' })).toBeInTheDocument();
    expect(
      screen.queryByRole('heading', { name: 'Earlier comparable sessions' }),
    ).not.toBeInTheDocument();
  });
});

describe('session result repetitions', () => {
  beforeEach(() => {
    vi.mocked(loadSummary).mockResolvedValue({
      data: deterministicSummary(demoSessionDetail),
      source: 'live',
      fallback: false,
    });
  });

  it('lists stored repetitions with times in seconds and rounded projected angles', async () => {
    vi.mocked(loadSession).mockResolvedValue({ data: liveSession(), source: 'live' });
    vi.mocked(loadRepEvents).mockResolvedValue({
      data: [
        {
          rep_index: 1,
          start_ms: 500,
          end_ms: 2250,
          projected_angle_min_deg: 71.2,
          projected_angle_max_deg: 118.4,
        },
        {
          rep_index: 2,
          start_ms: 3000,
          end_ms: null,
          projected_angle_min_deg: 70,
          projected_angle_max_deg: null,
        },
      ],
      source: 'live',
    });
    renderResult();

    const table = (await screen.findByText(/2 counted repetitions/i)).closest('table')!;
    expect(loadRepEvents).toHaveBeenCalledWith(LIVE_ID);
    expect(table).toHaveTextContent(/rounded 2D estimates from a single camera view/i);
    const rows = within(table).getAllByRole('row');
    expect(rows[1]).toHaveTextContent('1');
    expect(rows[1]).toHaveTextContent('0.5 → 2.3');
    expect(rows[1]).toHaveTextContent('71.2° – 118.4°');
    // A missing stored value is said to be missing, never filled in.
    expect(rows[2]).toHaveTextContent('3.0 → not available');
    expect(rows[2]).toHaveTextContent('70.0° – not available');
  });

  it('says plainly when no repetitions were stored', async () => {
    vi.mocked(loadSession).mockResolvedValue({
      data: liveSession({ quality_flags: ['REP_EVENTS_NOT_STORED'] }),
      source: 'live',
    });
    vi.mocked(loadRepEvents).mockResolvedValue({ data: [], source: 'live' });
    renderResult();

    expect(await screen.findByText(/no repetitions to list/i)).toBeInTheDocument();
    expect(screen.getByText(/could not be stored for this session/i)).toBeInTheDocument();
  });
});

const reviewRecord: ReviewRecord = {
  schema_version: 'rehabloop-review-record-1.0',
  context: {
    session_id: LIVE_ID,
    patient_id: '11111111-2222-4333-8444-555555555555',
    protocol: {
      id: '99999999-8888-4777-8666-555555555555',
      name: 'Seated knee extension',
      version: 2,
    },
    current_started_at: '2026-11-24T09:15:00Z',
    current_ended_at: '2026-11-24T09:20:00Z',
    persisted: true,
    simulated: false,
    model_version: 'movenet-singlepose-lightning',
    keypoint_mapping_version: 'movenet-17',
    analytics_version: 'engine-0.2.0',
  },
  previous: null,
  measures: [
    {
      key: 'completed_reps',
      label: 'Completed repetitions',
      unit: 'count',
      note: 'Counted by the movement engine',
      current: { value: 6, display: '6' },
      previous: null,
    },
  ],
  quality: { usable_frame_pct: 89.5, notes: ['89.5% of frames were usable'], flags: [] },
  rep_count_stored: 6,
  review_context: {
    statement: 'Stored measurements for physiotherapist review.',
    comparison_note: 'No comparable earlier session.',
    clinician_review_note: 'Interpretation belongs to the assigned physiotherapist.',
    disclaimer: 'Not clinical advice.',
  },
};

describe('session result review record actions', () => {
  beforeEach(() => {
    vi.mocked(loadSummary).mockResolvedValue({
      data: deterministicSummary(demoSessionDetail),
      source: 'live',
      fallback: false,
    });
    vi.mocked(loadRepEvents).mockResolvedValue({ data: [], source: 'live' });
  });

  afterEach(() => {
    // Unmount before restoring mocks, so no effect calls a reset loader.
    cleanup();
    vi.restoreAllMocks();
    document.body.classList.remove('rl-printing-session-record');
  });

  it('offers no record for a fixture session', async () => {
    vi.mocked(loadSession).mockResolvedValue({ data: demoSessionDetail, source: 'simulated' });
    renderResult();

    expect(await screen.findByRole('button', { name: /download record/i })).toBeDisabled();
    expect(screen.getByRole('button', { name: /print record/i })).toBeDisabled();
    expect(screen.getByText(/not available for demonstration sessions/i)).toBeInTheDocument();
  });

  it('downloads the server markdown under a name dated by the session start', async () => {
    vi.mocked(loadSession).mockResolvedValue({ data: liveSession(), source: 'live' });
    vi.mocked(loadReviewRecordMarkdown).mockResolvedValue('| Measure | Current video |');
    const createObjectURL = vi.fn(() => 'blob:record');
    Object.defineProperty(URL, 'createObjectURL', { configurable: true, value: createObjectURL });
    Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, value: vi.fn() });
    const downloads: string[] = [];
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
      this: HTMLAnchorElement,
    ) {
      downloads.push(this.download);
    });
    renderResult();

    fireEvent.click(await screen.findByRole('button', { name: /download record/i }));

    const filename = `rehabloop-record-2026-11-24-${LIVE_ID.slice(0, 8)}.md`;
    expect(await screen.findByText(`Downloaded as ${filename}.`)).toBeInTheDocument();
    expect(loadReviewRecordMarkdown).toHaveBeenCalledWith(LIVE_ID);
    expect(downloads).toEqual([filename]);
    expect(createObjectURL).toHaveBeenCalledOnce();
  });

  it('renders the stored record as a print table, then opens the print dialog', async () => {
    vi.mocked(loadSession).mockResolvedValue({ data: liveSession(), source: 'live' });
    vi.mocked(loadReviewRecord).mockResolvedValue({ data: reviewRecord, source: 'live' });
    const printSpy = vi.spyOn(window, 'print').mockImplementation(() => undefined);
    renderResult();

    fireEvent.click(await screen.findByRole('button', { name: /print record/i }));

    await waitFor(() => expect(printSpy).toHaveBeenCalledOnce());
    expect(loadReviewRecord).toHaveBeenCalledWith(LIVE_ID);
    const printout = screen.getByTestId('session-record-print');
    expect(
      within(printout).getByRole('columnheader', { name: /current video \(2026-11-24\)/i }),
    ).toBeInTheDocument();
    const row = within(printout).getByRole('row', { name: /completed repetitions/i });
    expect(row).toHaveTextContent('6');
    expect(row).toHaveTextContent('no comparable video');
    expect(printout).toHaveTextContent('saved to the RehabLoop database');
    expect(document.body).toHaveClass('rl-printing-session-record');
    expect(await screen.findByText(/sent to the browser.s print dialog/i)).toBeInTheDocument();
  });

  it('keeps the actions unavailable until a session is completed', async () => {
    vi.mocked(loadSession).mockResolvedValue({
      data: liveSession({ status: 'active' }),
      source: 'live',
    });
    vi.mocked(loadSummary).mockRejectedValue(
      new ApiError(409, { detail: 'Complete the session first', code: 'INVALID_STATE' }),
    );
    renderResult();

    expect(await screen.findByRole('button', { name: /download record/i })).toBeDisabled();
    expect(screen.getByText(/only for a completed session/i)).toBeInTheDocument();
  });
});
