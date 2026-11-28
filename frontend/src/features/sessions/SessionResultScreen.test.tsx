import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ThemeProvider } from '../../app/ThemeProvider';
import { ApiError } from '../../lib/api';
import { demoSessionDetail, deterministicSummary } from '../../lib/mocks/fixtures';
import { SessionResultScreen } from './SessionResultScreen';

vi.mock('../../lib/data', () => ({
  loadSession: vi.fn(),
  loadSummary: vi.fn(),
}));

import { loadSession, loadSummary } from '../../lib/data';

function renderResult() {
  render(
    <ThemeProvider>
      <MemoryRouter>
        <SessionResultScreen />
      </MemoryRouter>
    </ThemeProvider>,
  );
}

describe('session result explanation', () => {
  beforeEach(() => {
    vi.mocked(loadSession).mockResolvedValue({ data: demoSessionDetail, source: 'live' });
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

    expect(await screen.findByText(/no explanation available/i)).toBeInTheDocument();
    expect(screen.getByText(/this session was not completed/i)).toBeInTheDocument();
    expect(screen.queryByText(/preparing explanation/i)).not.toBeInTheDocument();
  });

  it('does not call a backend template AI-generated, and says when nothing was saved', async () => {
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

    expect(await screen.findByRole('heading', { name: /fixed template/i })).toBeInTheDocument();
    expect(screen.queryByText(/AI-generated explanation/i)).not.toBeInTheDocument();
    expect(screen.getByText(/explanatory text only; not clinical advice/i)).toBeInTheDocument();
    expect(screen.getAllByText(/was not saved/i).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/not saved — held in temporary memory/i).length).toBeGreaterThan(0);
  });

  it('only calls it AI-generated when the backend says a model wrote it', async () => {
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

    expect(await screen.findByText(/AI-generated explanation/i)).toBeInTheDocument();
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
    expect(screen.queryByText(/no explanation available/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/preparing explanation/i)).not.toBeInTheDocument();
  });
});
