import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ThemeProvider } from '../../app/ThemeProvider';
import { demoSessionDetail, deterministicSummary } from '../../lib/mocks/fixtures';
import type { SessionDetail } from '../../types';
import { SessionLinksContext, type SessionLinks } from './sessionLinks';

vi.mock('../../lib/data', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../lib/data')>()),
  loadSession: vi.fn(),
  loadSummary: vi.fn(),
  loadRepEvents: vi.fn(),
  loadReviewRecord: vi.fn(),
  loadReviewRecordMarkdown: vi.fn(),
}));
vi.mock('../../lib/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../lib/api')>();
  return {
    ...actual,
    api: { ...actual.api, shareSession: vi.fn(), markShareViewed: vi.fn() },
  };
});
vi.mock('sonner', async (importOriginal) => ({
  ...(await importOriginal<typeof import('sonner')>()),
  toast: { success: vi.fn(), info: vi.fn(), error: vi.fn() },
}));

import { toast } from 'sonner';
import { api } from '../../lib/api';
import { loadRepEvents, loadReviewRecord, loadSession, loadSummary } from '../../lib/data';
import { SessionResultScreen } from './SessionResultScreen';

const LIVE_ID = '3f2b8c1e-5d4a-4b6f-9a7e-1c2d3e4f5a6b';
const session: SessionDetail = {
  ...demoSessionDetail,
  session_id: LIVE_ID,
  status: 'completed',
  model_version: 'fixture-simulated',
  persisted: true,
  angle_trace: [],
  events: [],
};

function renderAs(links: SessionLinks | null, path = `/sessions/${LIVE_ID}/result`) {
  const tree: ReactNode = (
    <Routes>
      <Route path="/sessions/:id/result" element={<SessionResultScreen />} />
    </Routes>
  );
  render(
    <ThemeProvider>
      <MemoryRouter initialEntries={[path]}>
        {links ? (
          <SessionLinksContext.Provider value={links}>{tree}</SessionLinksContext.Provider>
        ) : (
          tree
        )}
      </MemoryRouter>
    </ThemeProvider>,
  );
}

const shareButton = () => screen.findByRole('button', { name: /share with assigned clinician/i });

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(loadSession).mockResolvedValue({ data: session, source: 'live' });
  vi.mocked(loadSummary).mockResolvedValue({
    data: deterministicSummary(session),
    source: 'live',
    fallback: true,
  });
  vi.mocked(loadRepEvents).mockResolvedValue({ data: [], source: 'live' });
  vi.mocked(loadReviewRecord).mockResolvedValue({ data: null, source: 'live' });
  vi.mocked(api.markShareViewed).mockResolvedValue({ session_id: LIVE_ID, viewed: true });
});

describe('sharing a session record', () => {
  it('sends a signed-in patient’s completed session to their assigned clinician', async () => {
    vi.mocked(api.shareSession).mockResolvedValue({
      session_id: LIVE_ID,
      shared_at: '2026-11-29T10:00:00Z',
      shared_with: [{ clinician_id: 'c-1', display_name: 'Synthetic Clinician' }],
      persisted: true,
    });
    renderAs({ mode: 'live', role: 'patient', refresh: () => undefined });

    fireEvent.click(await shareButton());

    await waitFor(() => expect(api.shareSession).toHaveBeenCalledWith(LIVE_ID));
    await waitFor(() =>
      expect(toast.success).toHaveBeenCalledWith(
        'Shared with Synthetic Clinician',
        expect.objectContaining({ description: expect.stringMatching(/shared with you/i) }),
      ),
    );
    expect(api.markShareViewed).not.toHaveBeenCalled();
  });

  it('reports a refused share without claiming it was sent', async () => {
    const { ApiError } = await import('../../lib/api');
    vi.mocked(api.shareSession).mockRejectedValue(
      new ApiError(409, { detail: 'No assigned clinician to share with', code: 'CONFLICT' }),
    );
    renderAs({ mode: 'live', role: 'patient', refresh: () => undefined });

    fireEvent.click(await shareButton());

    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith(
        'The record was not shared.',
        expect.objectContaining({ description: 'No assigned clinician to share with' }),
      ),
    );
    expect(toast.success).not.toHaveBeenCalled();
  });

  it('sends nothing in demo mode', async () => {
    renderAs(null);

    fireEvent.click(await shareButton());

    expect(api.shareSession).not.toHaveBeenCalled();
    expect(toast.info).toHaveBeenCalledWith('Demo session — nothing was sent.', expect.anything());
  });

  it('hides sharing for a clinician and marks the shared record as opened', async () => {
    renderAs({ mode: 'live', role: 'clinician', refresh: () => undefined });

    await waitFor(() => expect(api.markShareViewed).toHaveBeenCalledWith(LIVE_ID));
    expect(
      screen.queryByRole('button', { name: /share with assigned clinician/i }),
    ).not.toBeInTheDocument();
  });
});
