import { useState } from 'react';
import { PageHeader } from '@/components/PageHeader';
import { PageSection } from '@/components/PageSection';
import { Badge, Button } from '@/components/base';
import { Bell, Check, X } from '@/components/icon';
import { useNotifications } from '@/app/notificationsStore';
import { NotificationIcon } from './notificationIcon';
import { useSessionLinks } from '@/features/sessions/sessionLinks';
import { SharedRecordsPanel } from '@/features/protocols/SharedRecordsPanel';
import { StateMessage } from '@/components/StateMessage';

type Filter = 'all' | 'unread';

/** Full notification list: local illustrative notices in demo mode and shared
 * session records from the API for signed-in clinicians. */
export function NotificationsScreen() {
  const links = useSessionLinks();
  const { active, read, unreadCount, dismissedCount, markRead, markAllRead, dismiss, restoreAll } =
    useNotifications();
  const [filter, setFilter] = useState<Filter>('all');
  const shown = filter === 'unread' ? active.filter((n) => !read.includes(n.id)) : active;

  if (links.mode === 'checking') {
    return (
      <div className="screen-stack">
        <PageHeader
          eyebrow="Updates"
          title="Notifications"
          description="Checking the signed-in account."
          icon={<Bell className="size-5" aria-hidden="true" />}
        />
        <StateMessage kind="loading" title="Loading account…" />
      </div>
    );
  }

  if (links.mode === 'live') {
    return (
      <div className="screen-stack">
        <PageHeader
          eyebrow="Updates"
          title="Notifications"
          description={
            links.role === 'clinician'
              ? 'Session records shared by your assigned patients.'
              : 'Updates for your recorded sessions will appear here when available.'
          }
          icon={<Bell className="size-5" aria-hidden="true" />}
        />
        {links.role === 'clinician' ? (
          <SharedRecordsPanel />
        ) : (
          <section className="card">
            <StateMessage kind="empty" title="No notifications yet">
              There are no account notifications to show right now.
            </StateMessage>
          </section>
        )}
      </div>
    );
  }

  return (
    <div className="screen-stack">
      <PageHeader
        eyebrow="Updates"
        title="Notifications"
        description="Illustrative demo notices. Nothing here is real patient data or a clinical alert."
        icon={<Bell className="size-5" aria-hidden="true" />}
        badge={<Badge>{unreadCount} unread</Badge>}
        actions={
          <Button variant="outline" size="sm" onClick={markAllRead} disabled={unreadCount === 0}>
            <Check aria-hidden="true" /> Mark all as read
          </Button>
        }
      />

      <PageSection
        kicker="Inbox"
        title="Your updates"
        lead="Demo notices only. Read and dismissed state is remembered in this browser."
      >
        <section className="card" aria-labelledby="notif-list-title">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
            <h2 id="notif-list-title" className="m-0 font-display text-lg font-bold">
              {filter === 'unread' ? 'Unread' : 'All notifications'}
            </h2>
            <div className="chart-range" role="group" aria-label="Filter notifications">
              {(['all', 'unread'] as const).map((value) => (
                <button
                  key={value}
                  type="button"
                  className="chart-range-chip"
                  aria-pressed={filter === value}
                  onClick={() => setFilter(value)}
                >
                  {value === 'all' ? 'All' : 'Unread'}
                </button>
              ))}
            </div>
          </div>

          {shown.length === 0 ? (
            <p className="m-0 py-8 text-center text-sm text-[var(--muted-foreground)]">
              {filter === 'unread' ? 'You are all caught up.' : 'No notifications.'}
            </p>
          ) : (
            <ul className="m-0 flex list-none flex-col gap-2 p-0">
              {shown.map((item) => {
                const isRead = read.includes(item.id);
                return (
                  <li
                    key={item.id}
                    className="glass-row flex items-start gap-3 rounded-2xl border border-[var(--glass-border)] bg-[var(--glass)] p-4 shadow-[var(--shadow-soft)]"
                  >
                    <NotificationIcon kind={item.kind} />
                    <div className="min-w-0 flex-1">
                      <p className="m-0 flex flex-wrap items-baseline gap-x-2">
                        <span className={isRead ? 'text-sm font-medium' : 'text-sm font-bold'}>
                          {item.title}
                        </span>
                        {isRead ? null : (
                          <span className="text-[11px] font-bold uppercase tracking-wide text-[var(--primary)]">
                            New
                          </span>
                        )}
                        <span className="ml-auto text-[11px] tabular-nums text-[var(--muted-foreground)]">
                          {item.time}
                        </span>
                      </p>
                      <p className="m-0 mt-1 text-sm leading-relaxed text-[var(--muted-foreground)]">
                        {item.body}
                      </p>
                      <div className="mt-2 flex gap-2">
                        {isRead ? null : (
                          <Button variant="ghost" size="sm" onClick={() => markRead(item.id)}>
                            <Check aria-hidden="true" /> Mark as read
                          </Button>
                        )}
                        <Button variant="ghost" size="sm" onClick={() => dismiss(item.id)}>
                          <X aria-hidden="true" /> Dismiss
                        </Button>
                      </div>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}

          {dismissedCount > 0 ? (
            <p className="mb-0 mt-4 text-sm text-[var(--muted-foreground)]">
              {dismissedCount} dismissed.{' '}
              <button
                type="button"
                onClick={restoreAll}
                className="border-0 bg-transparent p-0 font-semibold text-[var(--primary)] underline"
              >
                Restore all
              </button>
            </p>
          ) : null}
        </section>
      </PageSection>
    </div>
  );
}
