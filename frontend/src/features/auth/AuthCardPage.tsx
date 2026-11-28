import type { ReactNode } from 'react';
import { motion } from 'motion/react';
import { Link } from 'react-router-dom';
import '@/styles/auth.css';
import { useReducedMotion } from '@/hooks/useReducedMotion';
import { ThemePicker } from '@/components/layout/ThemePicker';
import { HeartPulse } from '@/components/icon';
import { Button } from '@/components/base';

/** Single centred card on the shared auth background, for the short account
 * flows (forgot / reset password) that do not need the brand panel. */
export function AuthCardPage({
  titleId,
  icon,
  kicker,
  title,
  children,
}: {
  titleId: string;
  icon: ReactNode;
  kicker: string;
  title: string;
  children: ReactNode;
}) {
  const reduced = useReducedMotion();
  return (
    <div className="auth-page">
      <header className="flex h-16 w-full items-center gap-2 px-4 sm:px-8">
        <Link to="/" className="auth-slim-brand shrink-0" aria-label="RehabLoop home">
          <span className="flex size-9 items-center justify-center rounded-xl bg-primary bg-[image:var(--gradient-brand)] text-primary-foreground">
            <HeartPulse className="size-5" aria-hidden="true" />
          </span>
          <span aria-hidden="true">RehabLoop</span>
        </Link>
        <div className="ml-auto flex items-center gap-2">
          <ThemePicker />
          <Button variant="ghost" size="sm" asChild>
            <Link to="/sign-in">Sign in</Link>
          </Button>
        </div>
      </header>
      <main className="mx-auto w-full max-w-[30rem] px-4 pb-10 pt-6 sm:px-6 sm:pt-12">
        <motion.section
          aria-labelledby={titleId}
          className="auth-card"
          initial={reduced ? false : { opacity: 0, y: 16 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.4, ease: [0.22, 1, 0.36, 1] }}
        >
          <div className="flex items-center gap-3">
            <span className="icon-chip icon-chip-lg" aria-hidden="true">
              {icon}
            </span>
            <div className="min-w-0">
              <p className="section-kicker">{kicker}</p>
              <h1
                id={titleId}
                className="font-display text-2xl font-extrabold tracking-tight sm:text-3xl"
              >
                {title}
              </h1>
            </div>
          </div>
          {children}
        </motion.section>
      </main>
    </div>
  );
}
