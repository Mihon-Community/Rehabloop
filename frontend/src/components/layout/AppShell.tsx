import { Suspense, lazy, useCallback, useEffect, useRef, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { pageTitle } from '@/app/themes';
import { screenTitle } from './navItems';
import { PageTransition } from '@/components/PageTransition';
import { AnimatePresence, motion } from 'motion/react';
import { SafetyBanner } from '@/components/SafetyBanner';
import { TooltipProvider } from '@/components/ui/tooltip';
import { useFocusTrap } from '@/hooks/useFocusTrap';
import { useReducedMotion } from '@/hooks/useReducedMotion';
import { useStackedTables } from '@/hooks/useStackedTables';
import { useSessionLinks } from '@/features/sessions/sessionLinks';
import { MobileNav } from './MobileNav';
import { Sidebar } from './Sidebar';
import { Topbar } from './Topbar';
import '@/styles/nav.css';

/* cmdk + the dialog only download the first time the palette is opened. */
const CommandPalette = lazy(() =>
  import('@/components/CommandPalette').then((m) => ({ default: m.CommandPalette })),
);

const COLLAPSE_KEY = 'rehabloop-sidebar-collapsed';
const EASE = [0.22, 1, 0.36, 1] as const;

function readCollapsed(): boolean {
  try {
    return window.localStorage.getItem(COLLAPSE_KEY) === '1';
  } catch {
    return false;
  }
}

/** Responsive shell: floating inset sidebar, drawer + floating pill below lg. */
export function AppShell() {
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [collapsed, setCollapsed] = useState(readCollapsed);
  const [paletteOpen, setPaletteOpen] = useState(false);
  /* Sticky: once opened, the palette stays mounted and owns its own shortcut. */
  const [paletteMounted, setPaletteMounted] = useState(false);
  const { pathname } = useLocation();
  const drawerRef = useRef<HTMLDivElement>(null);
  const reduced = useReducedMotion();
  useStackedTables();
  const mainRef = useRef<HTMLElement>(null);
  const firstRender = useRef(true);
  const { refresh: refreshSessionLinks } = useSessionLinks();

  /* The shell mounts on entering the signed-in area, so this is where the
     account's role and latest completed session are resolved for navigation. */
  useEffect(() => {
    refreshSessionLinks();
  }, [refreshSessionLinks]);

  useEffect(() => {
    setDrawerOpen(false);
  }, [pathname]);

  /* Route changes: name the document after the new screen and move focus to
     <main> so keyboard and screen-reader users start from the new content
     rather than the link they activated. Skipped on first load. */
  useEffect(() => {
    document.title = `${screenTitle(pathname, pageTitle(pathname))} - RehabLoop`;
    if (firstRender.current) {
      firstRender.current = false;
      return;
    }
    mainRef.current?.focus({ preventScroll: true });
  }, [pathname]);

  const openPalette = useCallback(() => {
    setPaletteMounted(true);
    setPaletteOpen(true);
  }, []);

  /* Until the lazy palette is mounted, the shell handles the first Cmd/Ctrl+K
     itself (same rules as CommandPalette); afterwards the palette's listener
     takes over, so the shortcut is never handled twice. */
  useEffect(() => {
    if (paletteMounted) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        if (document.querySelector('[aria-modal="true"]')) return;
        openPalette();
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [paletteMounted, openPalette]);

  useFocusTrap(drawerOpen, drawerRef, () => setDrawerOpen(false));

  const toggleCollapsed = useCallback(() => {
    setCollapsed((value) => {
      try {
        window.localStorage.setItem(COLLAPSE_KEY, value ? '0' : '1');
      } catch {
        /* preference is cosmetic */
      }
      return !value;
    });
  }, []);

  const fade = reduced ? { duration: 0 } : { duration: 0.2, ease: EASE };
  const slide = reduced ? { duration: 0 } : { duration: 0.3, ease: EASE };

  return (
    <TooltipProvider delayDuration={150}>
      <div className="min-h-screen text-[var(--foreground)]">
        <a className="skip-link" href="#main-content">
          Skip to main content
        </a>

        <aside id="app-sidebar" data-collapsed={collapsed} className="nav-aside hidden lg:block">
          <Sidebar collapsed={collapsed} onToggleCollapse={toggleCollapsed} idPrefix="desktop" />
        </aside>

        <AnimatePresence>
          {drawerOpen ? (
            <div className="fixed inset-0 z-50 lg:hidden">
              <motion.button
                type="button"
                aria-label="Close navigation menu"
                onClick={() => setDrawerOpen(false)}
                className="absolute inset-0 size-full border-0 bg-black/45 backdrop-blur-sm"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                transition={fade}
              />
              <motion.div
                id="app-sidebar-drawer"
                ref={drawerRef}
                role="dialog"
                aria-modal="true"
                aria-label="Navigation menu"
                tabIndex={-1}
                className="floating-surface absolute inset-y-3 left-3 w-[min(280px,85vw)] overflow-hidden rounded-[24px] border border-[var(--sidebar-border)]"
                initial={{ opacity: 0, x: -24 }}
                animate={{ opacity: 1, x: 0 }}
                exit={{ opacity: 0, x: -24 }}
                transition={slide}
              >
                <Sidebar
                  idPrefix="drawer"
                  onNavigate={() => setDrawerOpen(false)}
                  onClose={() => setDrawerOpen(false)}
                />
              </motion.div>
            </div>
          ) : null}
        </AnimatePresence>

        <div className="nav-content min-h-screen px-3 sm:px-4 lg:pr-4" data-collapsed={collapsed}>
          <Topbar
            onMenuClick={() => setDrawerOpen(true)}
            menuOpen={drawerOpen}
            onSearchClick={openPalette}
          />

          {/* The reading column grows in steps so large displays get wider
              cards. Deep bottom padding below lg keeps the footer clear of the
              floating mobile pill. */}
          <div className="mx-auto w-full max-w-[1180px] px-1 pb-32 pt-6 sm:px-3 lg:pb-8 xl:max-w-[1360px] 2xl:max-w-[1600px] 2xl:px-6">
            <SafetyBanner />
            <main id="main-content" ref={mainRef} tabIndex={-1} className="outline-none">
              <PageTransition />
            </main>
            <footer className="app-footer meta">
              Prototype only · Angles are projected 2D estimates · No diagnosis, treatment advice or
              autonomous plan changes · Raw video is not stored by default
            </footer>
          </div>
        </div>

        <MobileNav onMoreClick={() => setDrawerOpen(true)} menuOpen={drawerOpen} />
        {paletteMounted ? (
          <Suspense fallback={null}>
            <CommandPalette open={paletteOpen} onOpenChange={setPaletteOpen} />
          </Suspense>
        ) : null}
      </div>
    </TooltipProvider>
  );
}
