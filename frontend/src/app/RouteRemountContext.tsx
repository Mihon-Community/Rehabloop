import { createContext, useCallback, useContext, useState, type ReactNode } from 'react';

type RouteRemountContextValue = {
  key: number;
  bump: () => void;
};

const RouteRemountContext = createContext<RouteRemountContextValue | null>(null);

/**
 * Remounts the route tree when a client-side navigation has changed the URL
 * but left the previous screen mounted. The active camera stream lives in the
 * camera module singleton, so remounting the routes does not drop it; the live
 * screen picks it up from the location state and the module singleton.
 */
export function RouteRemountProvider({ children }: { children: ReactNode }) {
  const [key, setKey] = useState(0);
  const bump = useCallback(() => setKey((value) => value + 1), []);
  return (
    <RouteRemountContext.Provider value={{ key, bump }}>
      {children}
    </RouteRemountContext.Provider>
  );
}

export function useRouteRemount(): RouteRemountContextValue {
  const context = useContext(RouteRemountContext);
  if (!context) throw new Error('useRouteRemount must be used within RouteRemountProvider');
  return context;
}