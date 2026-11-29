import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { useDemo } from '@/app/demoStore';
import { useNotifications } from '@/app/notificationsStore';
import { pageTitle } from '@/app/themes';
import { screenTitle } from './navItems';
import '@/styles/nav.css';
import { signOut } from '@/lib/auth';
import { api } from '@/lib/api';
import { loadSharedRecords } from '@/lib/data';
import { formatSessionDate } from '@/lib/format';
import { useSessionLinks } from '@/features/sessions/sessionLinks';
import { NotificationIcon } from '@/features/notifications/notificationIcon';
import type { SharedRecord } from '@/types';
import { HamburgerIcon } from './HamburgerIcon';
import { ThemePicker } from './ThemePicker';
import { Bell, ClipboardCheck, LogOut, Stethoscope } from '@/components/icon';
import { Search } from 'lucide-react';
import { Badge, Button, NotificationList, type StackNotification } from '@/components/base';
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { toast } from '@/components/ui/sonner';

interface TopbarProps {
  onMenuClick: () => void;
  menuOpen: boolean;
  onSearchClick?: () => void;
}

export function Topbar({ onMenuClick, menuOpen, onSearchClick }: TopbarProps) {
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const { role, setRole, setCameraMode } = useDemo();
  const {
    active: demoActive,
    unreadCount: demoUnreadCount,
    dismiss: dismissDemoNotification,
  } = useNotifications();
  const [notificationsOpen, setNotificationsOpen] = useState(false);
  const [dismissedIds, setDismissedIds] = useState<string[]>([]);
  const [signOutOpen, setSignOutOpen] = useState(false);
  const notificationsRef = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const bellRef = useRef<HTMLButtonElement>(null);
  const links = useSessionLinks();
  const [shared, setShared] = useState<SharedRecord[]>([]);
  const signedInClinician = links.mode === 'live' && links.role === 'clinician';
  // Demo notices are browser-only. Signed-in clinicians get records from the
  // API, and signed-in patients see no invented notifications.
  useEffect(() => {
    if (!signedInClinician) {
      setShared([]);
      return undefined;
    }
    let cancelled = false;
    const refresh = () =>
      loadSharedRecords()
        .then((result) => {
          if (!cancelled) setShared(result.data.filter((record) => !record.viewed_at));
        })
        .catch(() => undefined);
    void refresh();
    const timer = window.setInterval(refresh, 60_000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [signedInClinician, pathname]);
  const liveNotifications: StackNotification[] = shared.map((record) => ({
    id: `share-${record.session_id}-${record.shared_at}`,
    app: 'Shared record',
    title: `${record.patient_display_name ?? 'A patient'} shared a session record`,
    body: `Session video ${
      record.session_started_at ? formatSessionDate(record.session_started_at) : 'undated'
    }. Open it from "Shared with you" on the clinician dashboard.`,
    time: formatSessionDate(record.shared_at),
    icon: (
      <span className="flex size-8 items-center justify-center rounded-lg bg-[var(--accent)] text-[var(--primary)]">
        <ClipboardCheck className="size-4" />
      </span>
    ),
  }));
  const demoNotifications: StackNotification[] = demoActive.map((item) => ({
    id: item.id,
    app: 'Demo',
    title: item.title,
    body: item.body,
    time: item.time,
    icon: <NotificationIcon kind={item.kind} />,
  }));
  const notificationCandidates =
    links.mode === 'demo' ? demoNotifications : signedInClinician ? liveNotifications : [];
  const remainingNotifications = notificationCandidates.filter(
    (item) => !dismissedIds.includes(item.id),
  );
  const unreadCount = links.mode === 'demo' ? demoUnreadCount : remainingNotifications.length;

  function dismissNotification(id: string) {
    if (links.mode === 'demo') {
      dismissDemoNotification(id);
      return;
    }
    const record = shared.find((item) => `share-${item.session_id}-${item.shared_at}` === id);
    if (!record) return;
    setDismissedIds((previous) => (previous.includes(id) ? previous : [...previous, id]));
    void api
      .markShareViewed(record.session_id)
      .then(() => loadSharedRecords())
      .then((result) => setShared(result.data.filter((item) => !item.viewed_at)))
      .catch(() => {
        setDismissedIds((previous) => previous.filter((dismissedId) => dismissedId !== id));
      });
  }

  useEffect(() => {
    if (!notificationsOpen) return undefined;
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node;
      if (!notificationsRef.current?.contains(target) && !panelRef.current?.contains(target)) {
        setNotificationsOpen(false);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setNotificationsOpen(false);
        bellRef.current?.focus();
      }
    };
    panelRef.current?.focus();
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [notificationsOpen]);

  async function handleSignOut() {
    try {
      await signOut();
    } catch {
      /* demo mode has no session to clear */
    }
    setRole('patient');
    setCameraMode('review');
    setSignOutOpen(false);
    navigate('/');
    toast('Returned to start');
  }

  return (
    <header className="nav-topbar sticky top-3 z-30 flex h-16 items-center gap-3 px-3 sm:px-5">
      <button
        type="button"
        onClick={onMenuClick}
        aria-label={menuOpen ? 'Close navigation menu' : 'Open navigation menu'}
        aria-expanded={menuOpen}
        aria-controls={menuOpen ? 'app-sidebar-drawer' : 'app-sidebar'}
        className="icon-btn icon-btn-flush flex size-11 shrink-0 items-center justify-center rounded-full border border-[var(--border)] text-[var(--foreground)] hover:bg-[var(--accent)] sm:size-10 lg:hidden"
      >
        <HamburgerIcon open={menuOpen} />
      </button>

      <span
        className="hidden size-10 shrink-0 items-center justify-center rounded-2xl bg-[var(--accent)] text-[var(--primary)] sm:flex"
        aria-hidden="true"
      >
        <Stethoscope className="size-[18px]" />
      </span>

      <div className="min-w-[8rem] flex-1 overflow-hidden">
        {/* A breadcrumb, not the page heading — it was an <h1>, which gave
            every screen inside the shell two h1s once PageHeader renders the
            real one. Styled identically; it is now a <p> with a nav landmark
            name instead. Below sm the product name gives way to the page title
            alone: with the menu button and four controls in the bar there is
            no room for two parts, and the name is already on the drawer. */}
        <p
          aria-label="Current screen"
          className="m-0 flex min-w-0 items-center gap-2 font-display text-base font-extrabold leading-tight tracking-tight text-[var(--foreground)] sm:text-lg"
        >
          {/* Brand name in the display gradient; the solid text colour underneath
              is the fallback where background-clip is unsupported. */}
          <span className="hidden shrink-0 bg-[image:var(--gradient-text)] bg-clip-text text-[var(--primary)] [-webkit-text-fill-color:transparent] sm:inline">
            RehabLoop
          </span>
          <span
            className="hidden size-1.5 shrink-0 rounded-full bg-[var(--primary)] opacity-60 sm:inline-block"
            aria-hidden="true"
          />
          <span className="min-w-0 truncate font-bold text-[var(--foreground)]">
            {screenTitle(pathname, pageTitle(pathname))}
          </span>
        </p>
        <p className="mt-0.5 hidden truncate text-xs font-medium tracking-wide text-[var(--muted-foreground)] sm:block">
          Clinician-prescribed movement review
        </p>
      </div>

      {/* Clinical signature for the bar, kept to a hairline so it reads as
          chrome. Only appears from xl up, where there is width to spare after
          the breadcrumb and the actions. */}
      <svg
        className="ecg-rule hidden h-3 w-32 shrink-0 min-[1700px]:block"
        viewBox="0 0 120 10"
        aria-hidden="true"
      >
        <path d="M0 5h34l4-4 4 8 4-8 4 4h18l4-3 4 6 4-6 3 3h34" />
      </svg>

      <div className="ml-auto flex shrink-0 items-center gap-2">
        {links.mode === 'demo' ? (
          <>
            <Badge
              variant="outline"
              className="hidden min-[1500px]:inline-flex"
              title="Display-only demo role"
            >
              ROLE: {role.toUpperCase()}
            </Badge>
            <Badge
              variant="simulated"
              className="hidden sm:inline-flex"
              title="Fixture mode is never real inference"
            >
              DEMO
            </Badge>
          </>
        ) : null}

        {onSearchClick ? (
          <button
            type="button"
            onClick={onSearchClick}
            aria-label="Open command palette"
            aria-keyshortcuts="Control+K Meta+K"
            className="nav-search"
          >
            <Search className="size-4" aria-hidden="true" />
            <span>Jump to...</span>
            <kbd className="nav-kbd">Ctrl K</kbd>
          </button>
        ) : null}

        <div className="topbar-toolbar">
          <div className="relative" ref={notificationsRef}>
            <button
              type="button"
              ref={bellRef}
              onClick={() => setNotificationsOpen((value) => !value)}
              aria-label={`Notifications (${unreadCount} unread)`}
              aria-expanded={notificationsOpen}
              aria-controls="notifications-panel"
              className="icon-btn relative flex size-9 pointer-coarse:size-11 items-center justify-center rounded-full border border-transparent icon-btn-flush text-[var(--foreground)]"
            >
              <Bell aria-hidden="true" />
              {unreadCount ? (
                <span className="notif-badge absolute -right-1 -top-1 flex size-4 items-center justify-center rounded-full bg-[var(--destructive)] text-[10px] font-bold text-[var(--destructive-foreground)]">
                  {unreadCount}
                </span>
              ) : null}
            </button>
            {notificationsOpen
              ? createPortal(
                  <div
                    id="notifications-panel"
                    ref={panelRef}
                    tabIndex={-1}
                    role="dialog"
                    aria-label="Notifications"
                    data-state="open"
                    data-ui-anim="pop"
                    className="floating-surface fixed left-3 right-3 top-[4.75rem] z-50 rounded-[24px] border border-[var(--glass-border)] bg-[var(--glass-strong)] p-4 backdrop-blur-[18px] sm:left-auto sm:right-5 sm:w-[360px]"
                  >
                    <div className="mb-3 flex items-center justify-between border-b border-[var(--glass-border)] pb-3">
                      <div>
                        <p className="m-0 text-xs font-bold uppercase tracking-[0.14em] text-[var(--primary)]">
                          Updates
                        </p>
                        <h2 className="m-0 mt-0.5 font-display text-base font-bold">
                          Notifications
                        </h2>
                      </div>
                      <span className="flex size-7 items-center justify-center rounded-full bg-[var(--accent)] text-xs font-bold text-[var(--primary)]">
                        {unreadCount}
                      </span>
                    </div>
                    <NotificationList
                      notifications={remainingNotifications}
                      onDismiss={dismissNotification}
                    />
                    <Link
                      to="/notifications"
                      onClick={() => setNotificationsOpen(false)}
                      className="mt-3 block text-center text-sm font-semibold text-[var(--primary)] underline-offset-4 hover:underline"
                    >
                      View all notifications
                    </Link>
                  </div>,
                  document.body,
                )
              : null}
          </div>
          <ThemePicker />
          <span className="topbar-divider" aria-hidden="true" />
          <button
            type="button"
            onClick={() => setSignOutOpen(true)}
            aria-label="Sign out and return to landing page"
            aria-haspopup="dialog"
            title="Sign out / return to landing page"
            className="icon-btn icon-btn-flush flex size-9 shrink-0 items-center justify-center rounded-full border border-transparent text-[var(--foreground)] pointer-coarse:size-11"
          >
            <LogOut aria-hidden="true" />
          </button>
          <Dialog open={signOutOpen} onOpenChange={setSignOutOpen}>
            <DialogContent>
              <DialogHeader>
                <DialogTitle>Sign out?</DialogTitle>
                <DialogDescription>
                  You will return to the landing page and the demo role resets to patient.
                </DialogDescription>
              </DialogHeader>
              <DialogFooter>
                <DialogClose asChild>
                  <Button type="button" variant="outline">
                    Cancel
                  </Button>
                </DialogClose>
                <Button type="button" onClick={handleSignOut}>
                  Sign out
                </Button>
              </DialogFooter>
            </DialogContent>
          </Dialog>
        </div>
      </div>
    </header>
  );
}
