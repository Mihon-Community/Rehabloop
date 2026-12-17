import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { ThemeProvider } from '../app/ThemeProvider';
import { SessionLinksContext, type SessionLinks } from '../features/sessions/sessionLinks';
import { CommandPalette } from './CommandPalette';

// cmdk scrolls the selected item into view; jsdom does not implement it.
Element.prototype.scrollIntoView = () => undefined;

function LocationProbe() {
  const location = useLocation();
  return <output data-testid="location">{location.pathname}</output>;
}

function renderPalette(links?: SessionLinks) {
  const palette = (
    <ThemeProvider>
      <MemoryRouter initialEntries={['/home']}>
        <CommandPalette open onOpenChange={() => undefined} />
        <LocationProbe />
      </MemoryRouter>
    </ThemeProvider>
  );
  return links
    ? render(<SessionLinksContext.Provider value={links}>{palette}</SessionLinksContext.Provider>)
    : render(palette);
}

describe('command palette navigation', () => {
  it('sends a signed-in user to their own protocol, never the demo fixture', async () => {
    renderPalette({
      mode: 'live',
      role: 'clinician',
      protocolId: '11111111-2222-4333-8444-555555555555',
      latestSessionId: '66666666-7777-4888-8999-000000000000',
      refresh: () => undefined,
    });

    fireEvent.click(await screen.findByRole('option', { name: /Protocol/ }));

    expect(screen.getByTestId('location')).toHaveTextContent(
      '/protocols/11111111-2222-4333-8444-555555555555',
    );
  });

  it('keeps the labelled demo targets when signed out', async () => {
    renderPalette();

    fireEvent.click(await screen.findByRole('option', { name: /Protocol/ }));

    expect(screen.getByTestId('location')).toHaveTextContent('/protocols/protocol-demo-1');
  });
});
