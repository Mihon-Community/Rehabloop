import { useCallback, useSyncExternalStore } from 'react';

/* Illustrative, non-clinical notices only. There is no notifications backend:
   this is demo data, and only the read/dismissed state is kept, in this
   browser's localStorage. */
export type NotificationKind = 'record' | 'theme' | 'camera';

export interface AppNotification {
  id: string;
  kind: NotificationKind;
  title: string;
  body: string;
  time: string;
}

export const demoNotifications: AppNotification[] = [
  {
    id: 'demo-1',
    kind: 'record',
    title: 'Example session record',
    body: 'Illustrative notification only — no real patient data.',
    time: 'now',
  },
  {
    id: 'demo-2',
    kind: 'theme',
    title: 'Theme preference saved',
    body: 'Your theme choice is stored in this browser.',
    time: '09:50',
  },
  {
    id: 'demo-3',
    kind: 'camera',
    title: 'Camera framing tip',
    body: 'Check that the full leg is visible before starting a session.',
    time: '09:12',
  },
];

interface State {
  read: string[];
  dismissed: string[];
}

const STORAGE_KEY = 'rehabloop-notifications';
const EMPTY: State = { read: [], dismissed: [] };

const strings = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : [];

function load(): State {
  try {
    const parsed = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? 'null') as Partial<State> | null;
    return { read: strings(parsed?.read), dismissed: strings(parsed?.dismissed) };
  } catch {
    return EMPTY;
  }
}

let state: State = load();
const listeners = new Set<() => void>();

function commit(next: State) {
  state = next;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  } catch {
    /* storage unavailable: keep in-memory state for this session */
  }
  listeners.forEach((listener) => listener());
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};
const getSnapshot = () => state;

const addUnique = (list: string[], ids: string[]) => [...new Set([...list, ...ids])];

export function useNotifications() {
  const { read, dismissed } = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
  const active = demoNotifications.filter((n) => !dismissed.includes(n.id));
  const unreadCount = active.filter((n) => !read.includes(n.id)).length;

  const markRead = useCallback(
    (id: string) => commit({ ...state, read: addUnique(state.read, [id]) }),
    [],
  );
  const markAllRead = useCallback(
    () =>
      commit({
        ...state,
        read: addUnique(
          state.read,
          demoNotifications.map((n) => n.id),
        ),
      }),
    [],
  );
  const dismiss = useCallback(
    (id: string) => commit({ ...state, dismissed: addUnique(state.dismissed, [id]) }),
    [],
  );
  const restoreAll = useCallback(() => commit({ ...state, dismissed: [] }), []);

  return {
    active,
    read,
    unreadCount,
    dismissedCount: dismissed.length,
    markRead,
    markAllRead,
    dismiss,
    restoreAll,
  };
}
