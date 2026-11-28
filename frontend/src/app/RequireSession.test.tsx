import { render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  configured: true,
  session: null as { access_token: string } | null,
}));

vi.mock('@/lib/supabase', () => ({
  get supabaseConfigured() {
    return mocks.configured;
  },
  get supabase() {
    return mocks.configured
      ? {
          auth: {
            getSession: async () => ({ data: { session: mocks.session } }),
            onAuthStateChange: () => ({ data: { subscription: { unsubscribe: () => {} } } }),
          },
        }
      : null;
  },
}));
vi.mock('sonner', () => ({ toast: { info: vi.fn(), warning: vi.fn() } }));

import { markDemoAccess } from '@/lib/auth';
import { RequireSession } from './RequireSession';

function renderGuarded() {
  render(
    <MemoryRouter initialEntries={['/home']}>
      <Routes>
        <Route path="/sign-in" element={<p>Sign-in page</p>} />
        <Route element={<RequireSession />}>
          <Route path="/home" element={<p>Protected screen</p>} />
        </Route>
      </Routes>
    </MemoryRouter>,
  );
}

beforeEach(() => {
  mocks.configured = true;
  mocks.session = null;
  window.sessionStorage.clear();
});

afterEach(() => {
  window.sessionStorage.clear();
});

describe('RequireSession', () => {
  it('sends a signed-out visitor to sign in when Supabase is configured', async () => {
    renderGuarded();
    expect(await screen.findByText('Sign-in page')).toBeInTheDocument();
    expect(screen.queryByText('Protected screen')).not.toBeInTheDocument();
  });

  it('shows the screen once a session exists', async () => {
    mocks.session = { access_token: 'token' };
    renderGuarded();
    expect(await screen.findByText('Protected screen')).toBeInTheDocument();
  });

  it('lets a deliberate display-only demo visit through without signing anyone in', async () => {
    markDemoAccess();
    renderGuarded();
    expect(await screen.findByText('Protected screen')).toBeInTheDocument();
  });

  it('does not block builds with no Supabase project to check against', async () => {
    mocks.configured = false;
    renderGuarded();
    expect(await screen.findByText('Protected screen')).toBeInTheDocument();
  });
});
