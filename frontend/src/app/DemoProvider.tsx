import { useCallback, useMemo, useRef, useState, type ReactNode } from 'react';
import { ApiError } from '../lib/api';
import { loadLatestCompletedSessionId, loadMe, loadProtocols } from '../lib/data';
import { SessionLinksContext, type SessionLinks } from '../features/sessions/sessionLinks';
import { DemoContext } from './demoStore';

type ResolvedLinks = Omit<SessionLinks, 'refresh'>;

/**
 * Who is signed in, for navigation only (the backend still authorises every
 * request): demo mode keeps the labelled fixtures; a real account gets its own
 * newest completed session, or no session link at all — never a fixture.
 */
async function resolveSessionLinks(): Promise<ResolvedLinks> {
  let me: Awaited<ReturnType<typeof loadMe>>;
  try {
    me = await loadMe();
  } catch (error) {
    // 401: nobody is signed in (a display-only demo visit), so demo mode.
    if (error instanceof ApiError && error.status === 401) return { mode: 'demo' };
    // Anything else: a real account may be signed in, so offer no fixture.
    return { mode: 'live' };
  }
  if (me.source !== 'live') return { mode: 'demo' };
  const role = me.data.role;
  if (role !== 'patient') return { mode: 'live', role };
  const [latestSessionId, protocolId] = await Promise.all([
    loadLatestCompletedSessionId(),
    loadProtocols()
      .then((protocols) =>
        protocols.source === 'live'
          ? protocols.data.find((protocol) => protocol.approved)?.id
          : undefined,
      )
      .catch(() => undefined),
  ]);
  return { mode: 'live', role, latestSessionId, protocolId };
}

/** In-memory demo session state. Role is cosmetic; no credentials are stored. */
export function DemoProvider({ children }: { children: ReactNode }) {
  const [role, setRole] = useState<'patient' | 'clinician'>('patient');
  const [consentGiven, setConsentGiven] = useState(false);
  const [cameraMode, setCameraMode] = useState<'review' | 'camera'>('review');
  const [selectedProtocolId, setSelectedProtocolId] = useState('protocol-demo-1');
  // The session being captured in this tab; empty until Camera Setup starts one.
  const [sessionId, setSessionId] = useState('');

  // Resolved when the app shell mounts (after sign-in) and after a session is
  // completed or aborted; nothing is requested from public pages.
  const [links, setLinks] = useState<ResolvedLinks>({ mode: 'checking' });
  const latestRequest = useRef(0);
  const refresh = useCallback(() => {
    const request = ++latestRequest.current;
    setLinks({ mode: 'checking' });
    resolveSessionLinks()
      // Never leave navigation stuck on "checking": an unexpected failure is
      // treated like a signed-in account with no known session (no fixture).
      .catch((): ResolvedLinks => ({ mode: 'live' }))
      .then((next) => {
        if (request === latestRequest.current) setLinks(next);
      });
  }, []);
  const sessionLinks = useMemo<SessionLinks>(() => ({ ...links, refresh }), [links, refresh]);

  return (
    <DemoContext.Provider
      value={{
        role,
        setRole,
        consentGiven,
        setConsentGiven,
        cameraMode,
        setCameraMode,
        selectedProtocolId,
        setSelectedProtocolId,
        sessionId,
        setSessionId,
      }}
    >
      <SessionLinksContext.Provider value={sessionLinks}>{children}</SessionLinksContext.Provider>
    </DemoContext.Provider>
  );
}
