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

/* Grouped the way a care team talks about the work: who the patient is, the
   capture itself, the clinical record, then recovery. */
export const navGroups: { name: string; items: NavItem[] }[] = [
  {
    name: 'Patient',
    items: [
      { to: '/', label: 'Overview', icon: Home },
      { to: '/home', label: 'Patient home', icon: Activity },
    ],
  },
  {
    name: 'Session capture',
    items: [
      /* A live session is only ever entered from Camera setup, which creates
         it and hands over the short-lived stream token, so there is no
         separate "Live session" link to a fixed id. */
      { to: '/setup', label: 'Camera setup', icon: Video },
      { to: LATEST_RESULT_PATH, label: 'Result', icon: FileText },
    ],
  },
  {
    name: 'Clinical record',
    items: [
      { to: DEMO_PROTOCOL_PATH, label: 'Protocol', icon: ClipboardList },
      { to: '/follow-up', label: 'Follow-up record', icon: CalendarClock },
      { to: '/clinician', label: 'Clinician', icon: Stethoscope },
    ],
  },
  {
    name: 'Recovery',
    items: [{ to: '/twin', label: 'Recovery Twin', icon: Box }],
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
