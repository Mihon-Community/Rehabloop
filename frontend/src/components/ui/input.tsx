import * as React from 'react';
import { cva, type VariantProps } from 'class-variance-authority';
import { cn } from '@/lib/utils';

export const inputVariants = cva(
  'flex w-full rounded-xl border border-[var(--input)] bg-[color-mix(in_srgb,var(--card)_80%,transparent)] px-3.5 text-sm text-foreground transition-[box-shadow,border-color] duration-[180ms] ease-[cubic-bezier(0.22,1,0.36,1)] placeholder:text-muted-foreground file:border-0 file:bg-transparent file:text-sm file:font-medium focus-visible:border-[var(--ring)] focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-[color-mix(in_srgb,var(--ring)_35%,transparent)] disabled:cursor-not-allowed disabled:opacity-55 aria-[invalid=true]:border-[var(--danger)]',
  {
    variants: { size: { default: 'h-11', sm: 'h-9 text-xs', lg: 'h-12' } },
    defaultVariants: { size: 'default' },
  },
);

export interface InputProps
  extends Omit<React.ComponentProps<'input'>, 'size'>, VariantProps<typeof inputVariants> {}

const Input = React.forwardRef<HTMLInputElement, InputProps>(
  ({ className, type, size, ...props }, ref) => (
    <input type={type} ref={ref} className={cn(inputVariants({ size }), className)} {...props} />
  ),
);
Input.displayName = 'Input';

export { Input };
