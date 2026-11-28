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
      { to: '/setup', label: 'Camera setup', icon: Video },
      { to: '/sessions/session-demo-1/live', label: 'Live session', icon: Activity },
      { to: '/sessions/session-demo-1/result', label: 'Result', icon: FileText },
    ],
  },
  {
    name: 'Clinical record',
    items: [
      { to: '/protocols/protocol-demo-1', label: 'Protocol', icon: ClipboardList },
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

/** pageTitle() has no entry for /settings, so resolve it here. */
export function screenTitle(pathname: string, fallback: string): string {
  return pathname === '/settings' ? 'Settings' : fallback;
}
