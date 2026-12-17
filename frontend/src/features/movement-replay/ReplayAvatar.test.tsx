import { render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

/* The avatar reads the active theme to resolve its palette; the fallback
   schematic only needs a theme id. */
vi.mock('@/app/themeStore', () => ({
  useTheme: () => ({ themeId: 'clinical-teal' }),
}));

/* detectWebgl() caches its probe result module-wide, so each test re-imports
   a fresh copy after stubbing canvas support. */
async function importAvatar() {
  vi.resetModules();
  const module = await import('./ReplayAvatar');
  return module.default;
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('ReplayAvatar — WebGL fallback', () => {
  it('shows the labelled 2D schematic and no canvas when WebGL is unavailable', async () => {
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
    const ReplayAvatar = await importAvatar();

    render(<ReplayAvatar angle={100} variant="primary" />);

    expect(screen.getByText(/schematic 2D fallback — measured plane only/)).toBeInTheDocument();
    expect(document.querySelector('canvas')).toBeNull();
  });

  it('still announces the measured angle estimate in the accessible label', async () => {
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
    const ReplayAvatar = await importAvatar();

    render(<ReplayAvatar angle={100} variant="primary" context="this session" />);

    expect(
      screen.getByRole('img', {
        name: /Schematic avatar with lower leg at a projected knee angle estimate of 100 degrees \(this session\)/,
      }),
    ).toBeInTheDocument();
  });

  it('fires onReady so callers do not wait on a canvas that will never mount', async () => {
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
    const ReplayAvatar = await importAvatar();
    const onReady = vi.fn();

    render(<ReplayAvatar angle={100} variant="primary" onReady={onReady} />);

    expect(onReady).toHaveBeenCalled();
  });
});
