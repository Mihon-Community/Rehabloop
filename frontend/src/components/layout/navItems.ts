import {
  Activity,
  Bell,
  Box,
  CalendarClock,
  ClipboardList,
  FileText,
  Home,
  type IconComponent,
  Settings,
  Stethoscope,
  Video,
} from '@/components/icon';
import { DEMO_PROTOCOL_PATH, LATEST_RESULT_PATH } from '@/features/sessions/sessionLinks';

export interface NavItem {
  to: string;
  label: string;
  icon: IconComponent;
}

/* Ordered as the journey runs: start, capture a session, review the record,
   then clinician tools and preferences. */
export const navGroups: { name: string; items: NavItem[] }[] = [
  {
    name: 'Start',
    items: [
      { to: '/', label: 'Overview', icon: Home },
      { to: '/home', label: 'Patient home', icon: Activity },
    ],
  },
  {
    name: 'Your session',
    items: [
      /* A live session is only ever entered from Camera setup, which creates
         it and hands over the short-lived stream token, so there is no
         separate "Live session" link to a fixed id. */
      { to: '/setup', label: 'Camera setup', icon: Video },
      { to: LATEST_RESULT_PATH, label: 'Result', icon: FileText },
    ],
  },
  {
    name: 'Review',
    items: [
      { to: DEMO_PROTOCOL_PATH, label: 'Protocol', icon: ClipboardList },
      { to: '/follow-up', label: 'Follow-up record', icon: CalendarClock },
      { to: '/replay', label: 'Movement Replay', icon: Box },
    ],
  },
  {
    name: 'For clinicians',
    items: [{ to: '/clinician', label: 'Clinician', icon: Stethoscope }],
  },
  {
    name: 'Preferences',
    items: [
      { to: '/notifications', label: 'Notifications', icon: Bell },
      { to: '/settings', label: 'Settings', icon: Settings },
    ],
  },
];

export const navItems: NavItem[] = navGroups.flatMap((group) => group.items);

/**
 * The same groups with the "Result" link pointed straight at a resolved
 * session (so it is highlighted on that session's page). Static consumers such
 * as the command palette keep LATEST_RESULT_PATH, which resolves on arrival.
 */
export function withResultPath(resultPath: string, protocolPath?: string): typeof navGroups {
  return navGroups.map((group) => ({
    ...group,
    items: group.items.map((item) => {
      if (item.to === LATEST_RESULT_PATH) return { ...item, to: resultPath };
      if (protocolPath && item.to === DEMO_PROTOCOL_PATH) return { ...item, to: protocolPath };
      return item;
    }),
  }));
}

/** pageTitle() has no entry for /settings, so resolve it here. */
export function screenTitle(pathname: string, fallback: string): string {
  return pathname === '/settings' ? 'Settings' : fallback;
}
