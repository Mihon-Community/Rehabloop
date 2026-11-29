import { Toaster as Sonner, type ToasterProps } from 'sonner';

/** Themed toaster. Colours come from CSS variables so all six themes work. */
export function Toaster(props: ToasterProps) {
  return (
    <Sonner
      className="toaster group"
      mobileOffset={{ bottom: '6.5rem', left: '1rem', right: '1rem' }}
      toastOptions={{
        classNames: {
          toast:
            '!rounded-2xl !border !border-[var(--glass-border)] !bg-[var(--glass-strong)] !text-[var(--popover-foreground)] !shadow-[var(--shadow-lifted)] !backdrop-blur-[16px]',
          description: '!text-[var(--muted-foreground)]',
          actionButton: '!rounded-full !bg-[var(--primary)] !text-[var(--primary-foreground)]',
          cancelButton: '!rounded-full !bg-[var(--secondary)] !text-[var(--secondary-foreground)]',
        },
      }}
      {...props}
    />
  );
}

export { toast } from 'sonner';
