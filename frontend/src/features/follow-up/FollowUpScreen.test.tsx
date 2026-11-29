import { render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SessionDetail, SessionRecord, SummaryComparison } from '../../types';

vi.mock('@/lib/data', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/data')>()),
  loadSessions: vi.fn(),
  loadProgress: vi.fn(),
  loadSession: vi.fn(),
  loadSummary: vi.fn(),
}));

import { loadSession, loadSessions, loadSummary } from '@/lib/data';
import { demoSessionDetail } from '@/lib/mocks/fixtures';
import { FollowUpScreen } from './FollowUpScreen';

const LIVE_ID = '00000000-0000-0000-0000-000000000123';

const liveSession: SessionDetail = {
  ...demoSessionDetail,
  session_id: LIVE_ID,
  started_at: '2026-11-24T09:15:00Z',
  model_version: 'movenet-singlepose-lightning',
  simulated: undefined,
  persisted: true,
};

const comparison: SummaryComparison = {
  previous_session_id: '00000000-0000-0000-0000-000000000122',
  previous_started_at: '2026-11-20T09:12:00Z',
  protocol_id: liveSession.protocol_id,
  protocol_version: liveSession.protocol_version,
  model_version: liveSession.model_version,
  keypoint_mapping_version: liveSession.keypoint_mapping_version,
  analytics_version: liveSession.analytics_version,
  metrics: { completed_reps: 8, target_reps: 8, usable_frame_pct: 94.1 },
  quality_flags: [],
};

function history(...over: Partial<SessionRecord>[]): SessionRecord[] {
  return over.map((o, i) => ({
    id: `s${i}`,
    protocol_id: liveSession.protocol_id,
    protocol_version: liveSession.protocol_version,
    status: 'completed',
    quality_flags: [],
    ...o,
  }));
}

function renderScreen() {
  render(
    <MemoryRouter>
      <FollowUpScreen />
    </MemoryRouter>,
  );
}

beforeEach(() => {
  vi.resetAllMocks();
});

describe('FollowUpScreen', () => {
  it('shows the latest session beside the backend-chosen previous one, with both dates', async () => {
    vi.mocked(loadSessions).mockResolvedValue({
      data: history(
        { id: LIVE_ID, started_at: '2026-11-24T09:15:00Z', completed_reps: 6 },
        { id: 'earlier', started_at: '2026-11-20T09:12:00Z', completed_reps: 8 },
      ),
      source: 'live',
    });
    vi.mocked(loadSession).mockResolvedValue({ data: liveSession, source: 'live' });
    vi.mocked(loadSummary).mockResolvedValue({
      data: {
        headline: 'h',
        what_was_measured: 'w',
        observed_values: [],
        data_quality_note: 'q',
        clinician_review_note: 'c',
        comparison,
        persisted: true,
      },
      source: 'live',
      fallback: false,
    });

    renderScreen();

    const table = await screen.findByRole('table', {
      name: /current video and the previous video/i,
    });
    expect(loadSession).toHaveBeenCalledWith(LIVE_ID);
    expect(within(table).getByText(/Current video \(2026-11-24\)/)).toBeInTheDocument();
    expect(within(table).getByText(/Previous video \(2026-11-20\)/)).toBeInTheDocument();
    expect(within(table).getByText('6 of 8')).toBeInTheDocument();
    expect(within(table).getByText('8 of 8')).toBeInTheDocument();
    // Dated history is listed too.
    expect(screen.getByRole('table', { name: /recorded sessions/i })).toBeInTheDocument();
  });

  it('says plainly when there is no earlier session, and keeps the history', async () => {
    vi.mocked(loadSessions).mockResolvedValue({
      data: history({ id: LIVE_ID, started_at: '2026-11-24T09:15:00Z' }),
      source: 'live',
    });
    vi.mocked(loadSession).mockResolvedValue({ data: liveSession, source: 'live' });
    vi.mocked(loadSummary).mockResolvedValue({
      data: {
        headline: 'h',
        what_was_measured: 'w',
        observed_values: [],
        data_quality_note: 'q',
        clinician_review_note: 'c',
        comparison: null,
      },
      source: 'live',
      fallback: false,
    });

    renderScreen();

    expect(await screen.findByText(/no earlier session to compare with/i)).toBeInTheDocument();
    expect(screen.getByRole('table', { name: /recorded sessions/i })).toBeInTheDocument();
  });

  it('reports a failed comparison without hiding the session history', async () => {
    vi.mocked(loadSessions).mockResolvedValue({
      data: history({ id: LIVE_ID, started_at: '2026-11-24T09:15:00Z' }),
      source: 'live',
    });
    vi.mocked(loadSession).mockResolvedValue({ data: liveSession, source: 'live' });
    vi.mocked(loadSummary).mockRejectedValue(new Error('network'));

    renderScreen();

    expect(await screen.findByText(/comparison could not be loaded/i)).toBeInTheDocument();
    expect(screen.getByRole('table', { name: /recorded sessions/i })).toBeInTheDocument();
  });

  it('does not guess a latest session when the records carry no dates', async () => {
    vi.mocked(loadSessions).mockResolvedValue({
      data: history({ id: 'a' }, { id: 'b' }),
      source: 'live',
    });

    renderScreen();

    expect(await screen.findByText(/no completed, dated session to compare/i)).toBeInTheDocument();
    expect(loadSession).not.toHaveBeenCalled();
    expect(screen.getAllByText('Date not recorded').length).toBeGreaterThan(0);
  });

  it('labels demo history as simulated and says nothing was saved', async () => {
    vi.mocked(loadSessions).mockResolvedValue({
      data: history({ id: 'session-demo-1', started_at: '2026-11-24T09:15:00Z' }),
      source: 'simulated',
    });
    vi.mocked(loadSession).mockResolvedValue({ data: demoSessionDetail, source: 'simulated' });
    vi.mocked(loadSummary).mockResolvedValue({
      data: {
        headline: 'h',
        what_was_measured: 'w',
        observed_values: [],
        data_quality_note: 'q',
        clinician_review_note: 'c',
        comparison: null,
      },
      source: 'simulated',
      fallback: true,
    });

    renderScreen();

    expect(await screen.findByText(/demonstration data — nothing was saved/i)).toBeInTheDocument();
    expect(screen.getAllByText(/simulated/i).length).toBeGreaterThan(0);
  });

  it('shows an empty state when nothing has been recorded', async () => {
    vi.mocked(loadSessions).mockResolvedValue({ data: [], source: 'live' });
    renderScreen();
    expect(await screen.findByText(/no sessions recorded yet/i)).toBeInTheDocument();
  });
});
