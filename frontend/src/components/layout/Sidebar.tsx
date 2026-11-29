import { useMemo } from 'react';
import { NavLink } from 'react-router-dom';
import { motion } from 'motion/react';
import { prefetchRoute } from '@/app/routes';
import { Button } from '@/components/base';
import { HeartPulse, PanelLeftClose, PanelLeftOpen, X } from '@/components/icon';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { useReducedMotion } from '@/hooks/useReducedMotion';
import { latestResultPath, protocolPath, useSessionLinks } from '@/features/sessions/sessionLinks';
import { withResultPath, type NavItem } from './navItems';
import '@/styles/nav.css';

interface SidebarProps {
  onNavigate?: () => void;
  onClose?: () => void;
  /** Icon-only mode (desktop only). */
  collapsed?: boolean;
  onToggleCollapse?: () => void;
  /** Distinguishes the layoutId of the desktop and drawer instances. */
  idPrefix?: string;
}

function SidebarLink({
  item,
  collapsed,
  onNavigate,
  idPrefix,
  reduced,
}: {
  item: NavItem;
  collapsed: boolean;
  onNavigate?: () => void;
  idPrefix: string;
  reduced: boolean;
}) {
  const { to, label, icon: Icon } = item;
  const link = (
    <NavLink
      to={to}
      end={to === '/'}
      onClick={onNavigate}
      onMouseEnter={() => prefetchRoute(to)}
      onFocus={() => prefetchRoute(to)}
      aria-label={collapsed ? label : undefined}
      className="nav-link"
    >
      {({ isActive }) => (
        <>
          {isActive ? (
            <motion.span
              layoutId={`${idPrefix}-nav-pill`}
              className="nav-pill"
              aria-hidden="true"
              transition={
                reduced ? { duration: 0 } : { type: 'spring', stiffness: 420, damping: 36 }
              }
            />
          ) : null}
          <Icon className="size-[18px] shrink-0" aria-hidden="true" />
          <span className="nav-label truncate">{label}</span>
        </>
      )}
    </NavLink>
  );

  if (!collapsed) return link;
  return (
    <Tooltip>
      <TooltipTrigger asChild>{link}</TooltipTrigger>
      <TooltipContent side="right">{label}</TooltipContent>
    </Tooltip>
  );
}

/** Floating glass sidebar. Grouped labels, spring active pill, collapsible. */
export function Sidebar({
  onNavigate,
  onClose,
  collapsed = false,
  onToggleCollapse,
  idPrefix = 'desktop',
}: SidebarProps) {
  const reduced = useReducedMotion();
  const ToggleIcon = collapsed ? PanelLeftOpen : PanelLeftClose;
  const links = useSessionLinks();
  const resultPath = latestResultPath(links);
  const protocolLink = protocolPath(links);
  const groups = useMemo(
    () => withResultPath(resultPath, protocolLink),
    [resultPath, protocolLink],
  );

  return (
    <div className="sidebar-shell relative flex h-full flex-col overflow-hidden bg-[var(--sidebar)] text-[var(--sidebar-foreground)]">
      <div className="sidebar-glow" aria-hidden="true" />
      <div className="relative flex h-[68px] shrink-0 items-center gap-3 px-4">
        <span className="sidebar-logo-badge flex size-10 shrink-0 items-center justify-center rounded-2xl bg-[var(--sidebar-primary)] text-[var(--sidebar)]">
          <HeartPulse className="size-5" aria-hidden="true" />
        </span>
        <div className="nav-brand-text min-w-0 flex-1">
          <p className="font-display truncate text-base font-extrabold tracking-tight">RehabLoop</p>
          <p className="truncate text-xs text-[var(--sidebar-foreground)]">
            Movement intelligence · prototype
          </p>
        </div>
        {onClose ? (
          <Button
            type="button"
            variant="ghost"
            size="icon"
            onClick={onClose}
            aria-label="Close navigation menu"
            className="nav-collapse"
          >
            <X className="size-4" aria-hidden="true" />
          </Button>
        ) : null}
      </div>

      <nav aria-label="Screens" className="relative flex-1 space-y-5 overflow-y-auto px-3 py-3">
        {groups.map((group) => (
          <div key={group.name}>
            <p className="sidebar-group-label">{group.name}</p>
            <ul className="space-y-1">
              {group.items.map((item) => (
                <li key={item.label}>
                  <SidebarLink
                    item={item}
                    collapsed={collapsed}
                    onNavigate={onNavigate}
                    idPrefix={idPrefix}
                    reduced={reduced}
                  />
                </li>
              ))}
            </ul>
          </div>
        ))}
      </nav>

      <div className="relative shrink-0">
        <div className="sidebar-status">
          <span className="sidebar-status-dot" aria-hidden="true" />
          <p className="sidebar-status-text nav-status-text">
            {links.mode === 'live' ? (
              <>
                Signed-in account · stored records
                <br />
                Angles are projected 2D estimates
              </>
            ) : links.mode === 'checking' ? (
              <>
                Checking account…
                <br />
                Angles are projected 2D estimates
              </>
            ) : (
              <>
                Demo mode · fixture data only
                <br />
                No patient-identifiable information
              </>
            )}
          </p>
        </div>
        {onToggleCollapse ? (
          <div className="flex justify-center px-3 pb-3">
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  onClick={onToggleCollapse}
                  aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
                  aria-expanded={!collapsed}
                  aria-controls="app-sidebar"
                  className="nav-collapse"
                >
                  <ToggleIcon className="size-[18px]" aria-hidden="true" />
                </Button>
              </TooltipTrigger>
              <TooltipContent side="right">
                {collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
              </TooltipContent>
            </Tooltip>
          </div>
        ) : null}
      </div>
    </div>
  );
}
