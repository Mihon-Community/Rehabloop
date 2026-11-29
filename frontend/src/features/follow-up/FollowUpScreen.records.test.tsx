import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ReviewRecord, SessionRecord, SummaryPayload } from '../../types';

vi.mock('@/lib/data', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/data')>()),
  loadSessions: vi.fn(),
  loadProgress: vi.fn(),
  loadSession: vi.fn(),
  loadSummary: vi.fn(),
  loadAssignedPatients: vi.fn(),
  loadReviewRecord: vi.fn(),
  loadReviewRecordMarkdown: vi.fn(),
}));

import {
  loadAssignedPatients,
  loadProgress,
  loadReviewRecord,
  loadReviewRecordMarkdown,
  loadSession,
  loadSessions,
  loadSummary,
} from '@/lib/data';
import { ApiError } from '@/lib/api';
import { demoSessionDetail } from '@/lib/mocks/fixtures';
import { FollowUpScreen } from './FollowUpScreen';

const LIVE_ID = '1a2b3c4d-0000-4000-8000-000000000123';
const PREVIOUS_ID = '1a2b3c4d-0000-4000-8000-000000000122';
const PATIENT_ID = '00000000-0000-0000-0000-00000000000a';

const summary: SummaryPayload = {
  headline: 'h',
  what_was_measured: 'w',
  observed_values: [],
  data_quality_note: 'q',
  clinician_review_note: 'c',
  comparison: null,
};

const record: ReviewRecord = {
  schema_version: 'rehabloop-review-record-1.0',
  context: {
    session_id: LIVE_ID,
    patient_id: PATIENT_ID,
    protocol: {
      id: '00000000-0000-0000-0000-000000000101',
      name: 'Seated knee extension',
      version: 2,
    },
    current_started_at: '2026-11-24T09:15:00Z',
    current_ended_at: '2026-11-24T09:20:00Z',
    persisted: true,
    simulated: false,
    model_version: 'movenet-singlepose-lightning',
    keypoint_mapping_version: 'map-1',
    analytics_version: 'analytics-1',
  },
  previous: {
    session_id: PREVIOUS_ID,
    started_at: '2026-11-20T09:12:00Z',
    ended_at: null,
    quality_flags: [],
    quality_notes: ['Previous quality note.'],
  },
  measures: [
    {
      key: 'completed_reps',
      label: 'Repetitions counted',
      unit: 'repetitions',
      note: 'Counted by the session movement logic against the configured target.',
      current: { value: 6, display: '6 of 8 target' },
      previous: { value: 8, display: '8 of 8 target' },
    },
    {
      key: 'median_rep_duration_seconds',
      label: 'Median time per repetition',
      unit: 'seconds',
      note: 'Median duration of the counted repetitions.',
      current: { value: null, display: 'not available' },
      previous: { value: 3.2, display: '3.2 seconds' },
    },
  ],
  quality: { usable_frame_pct: 92, notes: ['Current quality note.'], flags: [] },
  rep_count_stored: 6,
  review_context: {
    statement: 'Review statement text.',
    comparison_note: 'Comparison note text.',
    clinician_review_note: 'Clinician review note text.',
    disclaimer: 'Disclaimer text.',
  },
};

function history(...over: Partial<SessionRecord>[]): SessionRecord[] {
  return over.map((o, i) => ({
    id: `s${i}`,
    protocol_id: record.context.protocol.id,
    protocol_version: 2,
    status: 'completed',
    quality_flags: [],
    ...o,
  }));
}

function renderAt(path: string) {
  render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/follow-up" element={<FollowUpScreen />} />
        <Route path="/follow-up/:patientId" element={<FollowUpScreen />} />
      </Routes>
    </MemoryRouter>,
  );
}

function mockLiveHistory() {
  const sessions = {
    data: history(
      { id: LIVE_ID, started_at: '2026-11-24T09:15:00Z' },
      { id: PREVIOUS_ID, started_at: '2026-11-20T09:12:00Z' },
    ),
    source: 'live' as const,
  };
  vi.mocked(loadSessions).mockResolvedValue(sessions);
  vi.mocked(loadProgress).mockResolvedValue(sessions);
  vi.mocked(loadSession).mockResolvedValue({
    data: { ...demoSessionDetail, session_id: LIVE_ID, simulated: undefined, persisted: true },
    source: 'live',
  });
  vi.mocked(loadSummary).mockResolvedValue({ data: summary, source: 'live', fallback: false });
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(loadAssignedPatients).mockResolvedValue({ data: [], source: 'live' });
});

afterEach(() => {
  // Unmount first, so no pending effect runs against restored mocks.
  cleanup();
  // Unmount before restoring mocks, so no effect calls a reset loader.
  cleanup();
  vi.restoreAllMocks();
  document.body.classList.remove('rl-printing-record');
});

describe('FollowUpScreen patient banner', () => {
  it('names the patient from the clinician’s assignment list', async () => {
    mockLiveHistory();
    vi.mocked(loadAssignedPatients).mockResolvedValue({
      data: [{ patient_id: PATIENT_ID, display_name: 'Alex Live' }],
      source: 'live',
    });
    renderAt(`/follow-up/${PATIENT_ID}`);

    expect(await screen.findByText('Alex Live')).toBeInTheDocument();
    expect(loadProgress).toHaveBeenCalledWith(PATIENT_ID);
  });

  it('falls back to the demo lookup when the patient is not in the list', async () => {
    mockLiveHistory();
    renderAt('/follow-up/patient-demo-2');
    expect(await screen.findByText('Demo patient B')).toBeInTheDocument();
  });
});

describe('FollowUpScreen review record actions', () => {
  it('downloads the markdown record with a dated file name', async () => {
    mockLiveHistory();
    vi.mocked(loadReviewRecordMarkdown).mockResolvedValue(
      '# RehabLoop session measurement record\n',
    );
    const createObjectURL = vi.fn<(blob: Blob) => string>(() => 'blob:record');
    const revokeObjectURL = vi.fn();
    Object.assign(URL, { createObjectURL, revokeObjectURL });
    const downloads: string[] = [];
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
      this: HTMLAnchorElement,
    ) {
      downloads.push(this.download);
    });

    renderAt('/follow-up');
    fireEvent.click(await screen.findByRole('button', { name: 'Download record (.md)' }));

    expect(
      await screen.findByText(/downloaded as rehabloop-record-2026-11-24-1a2b3c4d\.md/i),
    ).toBeInTheDocument();
    expect(loadReviewRecordMarkdown).toHaveBeenCalledWith(LIVE_ID);
    expect(loadReviewRecord).not.toHaveBeenCalled();
    expect(downloads).toEqual(['rehabloop-record-2026-11-24-1a2b3c4d.md']);
    const blob = createObjectURL.mock.calls[0][0];
    expect(blob.type).toBe('text/markdown;charset=utf-8');
  });

  it('shows the server’s refusal when the download fails', async () => {
    mockLiveHistory();
    vi.mocked(loadReviewRecordMarkdown).mockRejectedValue(
      new ApiError(409, { detail: 'Complete the session before requesting its review record' }),
    );
    renderAt('/follow-up');
    fireEvent.click(await screen.findByRole('button', { name: 'Download record (.md)' }));

    expect(await screen.findByText('Record was not downloaded')).toBeInTheDocument();
    expect(
      screen.getByText('Complete the session before requesting its review record'),
    ).toBeInTheDocument();
  });

  it('renders the JSON record as a print table, values exactly as displayed, then prints', async () => {
    mockLiveHistory();
    vi.mocked(loadReviewRecord).mockResolvedValue({ data: record, source: 'live' });
    let classDuringPrint = false;
    const print = vi.spyOn(window, 'print').mockImplementation(() => {
      classDuringPrint = document.body.classList.contains('rl-printing-record');
    });

    renderAt('/follow-up');
    fireEvent.click(await screen.findByRole('button', { name: 'Print record' }));

    const sheet = await screen.findByTestId('review-record-print');
    expect(loadReviewRecord).toHaveBeenCalledWith(LIVE_ID);
    expect(loadReviewRecordMarkdown).not.toHaveBeenCalled();
    await vi.waitFor(() => expect(print).toHaveBeenCalledTimes(1));
    expect(classDuringPrint).toBe(true);
    // Rendered outside the app root, so print CSS can leave everything else out.
    expect(sheet.parentElement).toBe(document.body);

    const table = within(sheet).getByRole('table');
    const headers = within(table)
      .getAllByRole('columnheader')
      .map((th) => th.textContent);
    expect(headers).toEqual([
      'Measure',
      'Current video (2026-11-24)',
      'Previous video (2026-11-20)',
      'Notes',
    ]);
    const reps = within(table).getByRole('row', { name: /Repetitions counted/ });
    expect(within(reps).getByText('6 of 8 target')).toBeInTheDocument();
    expect(within(reps).getByText('8 of 8 target')).toBeInTheDocument();
    const median = within(table).getByRole('row', { name: /Median time per repetition/ });
    expect(within(median).getByText('not available')).toBeInTheDocument();
    expect(within(median).getByText('3.2 seconds')).toBeInTheDocument();

    for (const text of [
      'Current quality note.',
      'Previous quality note.',
      'Review statement text.',
      'Comparison note text.',
      'Clinician review note text.',
      'Disclaimer text.',
    ]) {
      expect(within(sheet).getByText(text)).toBeInTheDocument();
    }
    expect(within(sheet).getByText(/saved to the RehabLoop database/)).toBeInTheDocument();

    // The print-only class is cleared once the browser reports printing is done.
    window.dispatchEvent(new Event('afterprint'));
    expect(document.body.classList.contains('rl-printing-record')).toBe(false);
  });

  it('never claims an in-memory record was saved', async () => {
    mockLiveHistory();
    vi.mocked(loadReviewRecord).mockResolvedValue({
      data: { ...record, context: { ...record.context, persisted: false, simulated: true } },
      source: 'simulated',
    });
    vi.spyOn(window, 'print').mockImplementation(() => {});

    renderAt('/follow-up');
    fireEvent.click(await screen.findByRole('button', { name: 'Print record' }));

    const sheet = await screen.findByTestId('review-record-print');
    expect(
      within(sheet).getByText(/not saved \(local in-memory session only\)/),
    ).toBeInTheDocument();
    expect(within(sheet).getByText(/simulated \(synthetic test input/)).toBeInTheDocument();
    expect(within(sheet).queryByText(/saved to the RehabLoop database/)).toBeNull();
  });

  it('prints nothing when no stored record is returned', async () => {
    mockLiveHistory();
    vi.mocked(loadReviewRecord).mockResolvedValue({ data: null, source: 'simulated' });
    const print = vi.spyOn(window, 'print').mockImplementation(() => {});

    renderAt('/follow-up');
    fireEvent.click(await screen.findByRole('button', { name: 'Print record' }));

    expect(await screen.findByText('No stored record could be loaded')).toBeInTheDocument();
    expect(print).not.toHaveBeenCalled();
    expect(screen.queryByTestId('review-record-print')).toBeNull();
  });

  it('hides both actions for simulated fixture sessions', async () => {
    vi.mocked(loadSessions).mockResolvedValue({
      data: history({ id: 'session-demo-1', started_at: '2026-11-24T09:15:00Z' }),
      source: 'simulated',
    });
    vi.mocked(loadSession).mockResolvedValue({ data: demoSessionDetail, source: 'simulated' });
    vi.mocked(loadSummary).mockResolvedValue({
      data: summary,
      source: 'simulated',
      fallback: true,
    });

    renderAt('/follow-up');

    expect(await screen.findByText('Not available for demonstration sessions')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Download record (.md)' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Print record' })).toBeNull();
    expect(loadReviewRecord).not.toHaveBeenCalled();
    expect(loadReviewRecordMarkdown).not.toHaveBeenCalled();
  });
});
