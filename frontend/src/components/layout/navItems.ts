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

export interface NavItem {
  to: string;
  label: string;
  icon: IconComponent;
}

/* Ordered as the journey runs: start, read the protocol and capture a session,
   look back at what was recorded, then the clinician's view, then preferences. */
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
      { to: '/protocols/protocol-demo-1', label: 'Protocol', icon: ClipboardList },
      { to: '/setup', label: 'Camera setup', icon: Video },
      { to: '/sessions/session-demo-1/live', label: 'Live session', icon: Activity },
      { to: '/sessions/session-demo-1/result', label: 'Result', icon: FileText },
    ],
  },
  {
    name: 'Review',
    items: [
      { to: '/twin', label: 'Recovery Twin', icon: Box },
      { to: '/follow-up', label: 'Follow-up record', icon: CalendarClock },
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

/** pageTitle() has no entry for /settings, so resolve it here. */
export function screenTitle(pathname: string, fallback: string): string {
  return pathname === '/settings' ? 'Settings' : fallback;
}
