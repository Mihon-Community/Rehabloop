/**
 * Tiny, dependency-free label module so eagerly loaded components (such as
 * SimulatedBadge) can show the simulated-data label without pulling the whole
 * mock fixtures module into the entry chunk. `lib/mocks/fixtures` re-exports it.
 */
export const SIMULATED_LABEL = 'SIMULATED — synthetic demo data, not real inference';
