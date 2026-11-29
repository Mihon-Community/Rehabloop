import * as React from 'react';
import { cn } from '@/lib/utils';
import { Input } from '@/components/ui/input';

/* Input is the shared ui/input (44px glass style); Textarea reuses its class list. */
const FIELD =
  'w-full rounded-xl border border-[var(--input)] bg-[color-mix(in_srgb,var(--card)_80%,transparent)] px-3.5 py-2 text-sm text-[var(--foreground)] transition-[box-shadow,border-color] duration-[180ms] ease-[cubic-bezier(0.22,1,0.36,1)] placeholder:text-[var(--muted-foreground)] focus-visible:border-[var(--ring)] focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-[color-mix(in_srgb,var(--ring)_35%,transparent)] disabled:opacity-55 aria-[invalid=true]:border-[var(--danger)]';

const Textarea = React.forwardRef<HTMLTextAreaElement, React.ComponentProps<'textarea'>>(
  ({ className, ...props }, ref) => (
    <textarea ref={ref} className={cn('flex', FIELD, className)} {...props} />
  ),
);
Textarea.displayName = 'Textarea';

export { Input, Textarea };
