import '@testing-library/jest-dom/vitest';
import { configure } from '@testing-library/react';
import { afterEach } from 'vitest';
import { clearRequestCache } from '@/lib/api';

/* The API client reuses identical GETs for a few seconds; tests must not see
   another test's responses. */
afterEach(() => clearRequestCache());

/* Screens are lazy-loaded and pull in charts and motion, so under a full
   parallel run the default 1s wait for findBy* queries is too tight. This only
   lengthens how long a query keeps retrying; a missing element still fails. */
configure({ asyncUtilTimeout: 15000 });

/** Recharts' ResponsiveContainer needs ResizeObserver in jsdom. */
class ResizeObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}

if (!('ResizeObserver' in globalThis)) {
  Object.defineProperty(globalThis, 'ResizeObserver', {
    value: ResizeObserverStub,
    writable: true,
  });
}

/** jsdom has no matchMedia; default to "no reduced motion". */
if (typeof window !== 'undefined' && typeof window.matchMedia !== 'function') {
  Object.defineProperty(window, 'matchMedia', {
    value: (query: string) => ({
      matches: false,
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
      dispatchEvent: () => false,
    }),
    writable: true,
  });
}
