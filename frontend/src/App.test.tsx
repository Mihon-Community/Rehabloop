import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import App from './App';
import { markDemoAccess } from './lib/auth';
import { loadLatestCompletedSessionId, loadMe } from './lib/data';
import { mockMeasurements, SIMULATED_LABEL } from './lib/mocks';

vi.mock('./lib/data', () => ({
  loadProtocols: vi.fn(async () => ({ data: [], source: 'simulated' })),
  loadSessions: vi.fn(async () => ({ data: [], source: 'simulated' })),
  loadSession: vi.fn(async () => ({ data: null, source: 'simulated' })),
  loadSummary: vi.fn(async () => ({ data: null, source: 'simulated', fallback: true })),
  loadProgress: vi.fn(async () => ({ data: [], source: 'simulated' })),
  loadMe: vi.fn(),
  loadLatestCompletedSessionId: vi.fn(async () => undefined),
  loadSharedRecords: vi.fn(async () => ({ data: [], source: 'live' })),
  isUuid: (value: string) => /^[0-9a-f-]{36}$/i.test(value),
  demoPatients: [],
  demoProtocols: [],
  demoSessions: [],
}));

const LIVE_ID = '3f2b8c1e-5d4a-4b6f-9a7e-1c2d3e4f5a6b';

function renderAt(path: string) {
  render(
    <MemoryRouter initialEntries={[path]}>
      <App />
    </MemoryRouter>,
  );
}

beforeEach(() => {
  vi.mocked(loadMe).mockResolvedValue({
    data: { id: 'demo', role: 'patient', display_name: 'Demo' },
    source: 'simulated',
  });
  vi.mocked(loadLatestCompletedSessionId).mockResolvedValue(undefined);
  /* The app shell sits behind RequireSession. When the environment configures
     a Supabase project (the frontend container sets VITE_SUPABASE_URL and
     VITE_SUPABASE_ANON_KEY), a visitor with no session is sent to /sign-in, so
     these tests enter the shell the way a demo visitor does. */
  markDemoAccess();
});

afterEach(() => {
  window.sessionStorage.clear();
});

describe('RehabLoop public journey', () => {
  it('opens on the public landing page with safety messaging', async () => {
    render(
      <MemoryRouter future={{ v7_relativeSplatPath: true, v7_startTransition: true }}>
        <App />
      </MemoryRouter>,
    );
    // Routes are lazy-loaded, so wait for the landing page to arrive.
    expect(
      await screen.findByRole(
        'heading',
        { name: /see how a prescribed movement was performed/i },
        // Lazy routes (and the Three.js landing scene) can take longer than the
        // default 1 s under a full parallel suite; the content is correct, so
        // wait for it instead of flaking on timing.
        { timeout: 20000 },
      ),
    ).toBeInTheDocument();
    expect(screen.getAllByText(/prototype, not a medical device/i).length).toBeGreaterThan(0);
    expect(screen.getByRole('navigation', { name: /public navigation/i })).toBeInTheDocument();
    expect(screen.getAllByRole('link', { name: /get started/i }).length).toBeGreaterThan(0);
  });

  it('shows the app shell with sign-out on a dashboard route', async () => {
    renderAt('/home');
    expect(await screen.findByRole('navigation', { name: /screens/i })).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: /sign out and return to landing page/i }),
    ).toBeInTheDocument();
  });

  it('labels every mock event as simulated', () => {
    expect(SIMULATED_LABEL).toContain('SIMULATED');
    for (const event of mockMeasurements) {
      expect(event.simulated).toBe(true);
    }
  });
});

describe('session navigation', () => {
  async function resultLink() {
    const nav = await screen.findByRole('navigation', { name: /screens/i });
    return within(nav).getByRole('link', { name: 'Result' });
  }

  it('keeps the fixture session for demo mode only', async () => {
    renderAt('/settings');
    await resultLink();
    await vi.waitFor(
      async () =>
        expect(await resultLink()).toHaveAttribute('href', '/sessions/session-demo-1/result'),
      { timeout: 15000 },
    );
    expect(screen.queryByRole('link', { name: 'Live session' })).not.toBeInTheDocument();
  });

  it("opens a signed-in patient's own newest completed session", async () => {
    vi.mocked(loadMe).mockResolvedValue({
      data: { id: 'p1', role: 'patient', display_name: null },
      source: 'live',
    });
    vi.mocked(loadLatestCompletedSessionId).mockResolvedValue(LIVE_ID);
    renderAt('/settings');
    await resultLink();
    await vi.waitFor(
      async () => expect(await resultLink()).toHaveAttribute('href', `/sessions/${LIVE_ID}/result`),
      {
        timeout: 15000,
      },
    );
    expect(document.querySelector('a[href*="session-demo-1"]')).toBeNull();
  });

  it('never offers a fixture to a signed-in patient with no completed session', async () => {
    vi.mocked(loadMe).mockResolvedValue({
      data: { id: 'p1', role: 'patient', display_name: null },
      source: 'live',
    });
    renderAt('/sessions/latest/result');
    expect(await screen.findByText(/no completed session yet/i)).toBeInTheDocument();
    expect(await resultLink()).toHaveAttribute('href', '/sessions/latest/result');
    expect(document.querySelector('a[href*="session-demo-1"]')).toBeNull();
  });
});

describe('patient-only pages', () => {
  it('points a signed-in clinician to the dashboard instead of a role error', async () => {
    vi.mocked(loadMe).mockResolvedValue({
      data: { id: 'c1', role: 'clinician', display_name: null },
      source: 'live',
    });
    renderAt('/home');
    expect(
      await screen.findByRole('heading', { name: /this page is for patients/i }),
    ).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /open the clinician dashboard/i })).toHaveAttribute(
      'href',
      '/clinician',
    );
    expect(screen.queryByText(/patient role required/i)).not.toBeInTheDocument();
  });

  it('does not block demo mode', async () => {
    renderAt('/home');
    expect(await screen.findByRole('heading', { name: 'Patient home' })).toBeInTheDocument();
    expect(screen.queryByText(/this page is for patients/i)).not.toBeInTheDocument();
  });
});
