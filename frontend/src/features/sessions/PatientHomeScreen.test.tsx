import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { DemoProvider } from '../../app/DemoProvider';
import type { DemoProtocol } from '../../types';
import { PatientHomeScreen } from './PatientHomeScreen';
import { SessionLinksContext, type SessionLinks } from './sessionLinks';

vi.mock('../../lib/data', () => ({
  loadProtocols: vi.fn(),
  loadSessions: vi.fn(async () => ({ data: [], source: 'simulated' })),
}));

import { loadProtocols } from '../../lib/data';

const protocol: DemoProtocol = {
  id: 'p1',
  name: 'Seated knee extension — demonstration protocol',
  side: 'right',
  target_reps: 8,
  target_angle_min_deg: 105,
  target_angle_max_deg: 120,
  instructions: 'Instructions',
  stop_instructions: 'Stop instructions',
  version: 1,
  approved: true,
  camera_view: 'side',
};

function renderHome() {
  render(
    <MemoryRouter>
      <DemoProvider>
        <PatientHomeScreen />
      </DemoProvider>
    </MemoryRouter>,
  );
}

describe('patient home clinical gate', () => {
  it('shows read-only demo mode and suggests no exercise without an approved protocol', async () => {
    vi.mocked(loadProtocols).mockResolvedValue({
      data: [{ ...protocol, approved: false }],
      source: 'simulated',
    });
    renderHome();
    expect(await screen.findByText(/read-only demo mode/i)).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /review protocol/i })).not.toBeInTheDocument();
    expect(screen.getByText(/no exercise is suggested/i)).toBeInTheDocument();
  });

  it('lets the patient choose between approved protocols and shows the exercise', async () => {
    const elbow = {
      ...protocol,
      id: 'protocol-elbow',
      name: 'Elbow flexion — demonstration protocol',
      exercise_type: 'elbow_flexion',
      measured_joint: 'elbow',
      side: 'left' as const,
    };
    vi.mocked(loadProtocols).mockResolvedValue({
      data: [protocol, elbow],
      source: 'live',
    });
    renderHome();
    const select = await screen.findByLabelText(/start with/i);
    expect(select).toHaveValue(protocol.id);
    const options = Array.from(select.querySelectorAll('option')).map((option) => option.value);
    expect(options).toEqual([protocol.id, 'protocol-elbow']);
    fireEvent.change(select, { target: { value: 'protocol-elbow' } });
    await waitFor(() => expect(select).toHaveValue('protocol-elbow'));
  });

  it('shows the assigned protocol and a review link when approved', async () => {
    vi.mocked(loadProtocols).mockResolvedValue({ data: [protocol], source: 'simulated' });
    renderHome();
    expect(await screen.findByRole('link', { name: /review protocol/i })).toBeInTheDocument();
    expect(screen.getByText(/clinician-approved protocol present/i)).toBeInTheDocument();
  });
});

describe('patient home result links', () => {
  const LIVE_ID = '3f2b8c1e-5d4a-4b6f-9a7e-1c2d3e4f5a6b';

  function renderWithLinks(links: Omit<SessionLinks, 'refresh'>) {
    render(
      <MemoryRouter>
        <DemoProvider>
          <SessionLinksContext.Provider value={{ ...links, refresh: () => undefined }}>
            <PatientHomeScreen />
          </SessionLinksContext.Provider>
        </DemoProvider>
      </MemoryRouter>,
    );
  }

  it("opens the signed-in patient's own latest result, never the fixture", async () => {
    vi.mocked(loadProtocols).mockResolvedValue({ data: [protocol], source: 'live' });
    renderWithLinks({ mode: 'live', role: 'patient', latestSessionId: LIVE_ID });
    expect(
      await screen.findByRole('link', { name: /review latest result \(no camera\)/i }),
    ).toHaveAttribute('href', `/sessions/${LIVE_ID}/result`);
    expect(screen.getByRole('link', { name: /^view latest result/i })).toHaveAttribute(
      'href',
      `/sessions/${LIVE_ID}/result`,
    );
    expect(document.querySelector('a[href*="session-demo-1"]')).toBeNull();
  });

  it('uses the resolving route when a signed-in patient has no completed session', async () => {
    vi.mocked(loadProtocols).mockResolvedValue({ data: [protocol], source: 'live' });
    renderWithLinks({ mode: 'live', role: 'patient' });
    expect(
      await screen.findByRole('link', { name: /review latest result \(no camera\)/i }),
    ).toHaveAttribute('href', '/sessions/latest/result');
    expect(document.querySelector('a[href*="session-demo-1"]')).toBeNull();
  });

  it('keeps the labelled fixture session in demo mode', async () => {
    vi.mocked(loadProtocols).mockResolvedValue({ data: [protocol], source: 'simulated' });
    renderWithLinks({ mode: 'demo' });
    expect(
      await screen.findByRole('link', { name: /review latest result \(no camera\)/i }),
    ).toHaveAttribute('href', '/sessions/session-demo-1/result');
  });
});
