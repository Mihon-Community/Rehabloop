import { createContext, useContext } from 'react';

/** The labelled fixture session. Only ever opened in demo mode. */
export const DEMO_SESSION_ID = 'session-demo-1';

/**
 * A stable route for "the newest result", for links that cannot read React
 * context (the command palette's static list). It resolves to the real latest
 * completed session, the fixture in demo mode, or an honest empty state.
 */
export const LATEST_RESULT_PATH = '/sessions/latest/result';

/** The labelled fixture protocol's page. Only ever linked in demo mode. */
export const DEMO_PROTOCOL_PATH = '/protocols/protocol-demo-1';

/**
 * - `checking`: the signed-in identity has not been resolved yet.
 * - `demo`: nobody is signed in (or the backend is unreachable), so labelled
 *   fixtures are the only thing to show.
 * - `live`: a real account is signed in; fixture links must not be offered.
 */
export type SessionLinksMode = 'checking' | 'demo' | 'live';

export interface SessionLinks {
  mode: SessionLinksMode;
  /** Backend role of the signed-in account (`live` mode only). Display/navigation only. */
  role?: string;
  /** Newest completed live session of the signed-in patient, when there is one. */
  latestSessionId?: string;
  /** The signed-in patient's own approved protocol, when there is one. */
  protocolId?: string;
  /** Re-resolve identity and latest session (after sign-in, completing or aborting). */
  refresh: () => void;
}

/**
 * Outside a provider (isolated screen tests) there is no signed-in identity to
 * resolve, which is demo mode. The app always mounts the real provider.
 */
const outsideProvider: SessionLinks = { mode: 'demo', refresh: () => undefined };

export const SessionLinksContext = createContext<SessionLinks>(outsideProvider);

export function useSessionLinks(): SessionLinks {
  return useContext(SessionLinksContext);
}

/**
 * The session a "latest result" link should open: the fixture only in demo
 * mode, the real newest completed session when signed in, and `undefined`
 * while checking or when a signed-in account has none (never a fixture).
 */
export function latestResultSessionId(links: SessionLinks): string | undefined {
  if (links.mode === 'demo') return DEMO_SESSION_ID;
  if (links.mode === 'live') return links.latestSessionId;
  return undefined;
}

/**
 * Where a "Protocol" link should go: the fixture only in demo mode, the signed-in
 * patient's own protocol, otherwise patient home (which lists assigned protocols
 * and explains when there are none). Never another account's or a fixture's id.
 */
export function protocolPath(links: SessionLinks): string {
  if (links.mode === 'demo') return DEMO_PROTOCOL_PATH;
  if (links.mode === 'live' && links.protocolId) return `/protocols/${links.protocolId}`;
  return '/home';
}

/** Direct link to the latest result when known, otherwise the resolving route. */
export function latestResultPath(links: SessionLinks): string {
  const id = latestResultSessionId(links);
  return id ? `/sessions/${id}/result` : LATEST_RESULT_PATH;
}
