import { useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { useTheme } from '@/app/themeStore';
import { themes } from '@/app/themes';
import { withResultPath } from '@/components/layout/navItems';
import { latestResultPath, protocolPath, useSessionLinks } from '@/features/sessions/sessionLinks';
import { Check, Palette } from '@/components/icon';
import {
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from '@/components/ui/command';

interface CommandPaletteProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

/** Cmd/Ctrl+K palette: jump between routes and switch theme. Navigation only. */
export function CommandPalette({ open, onOpenChange }: CommandPaletteProps) {
  const navigate = useNavigate();
  const { themeId, setThemeId } = useTheme();
  // Resolve the session/protocol links like the sidebar does: a signed-in
  // user must never be sent to the demo fixture ids. Outside a provider
  // (isolated tests) this is demo mode, matching the static targets.
  const links = useSessionLinks();
  const groups = withResultPath(latestResultPath(links), protocolPath(links));

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        /* Do not stack on another modal (sign-out dialog, mobile drawer);
           the palette's own dialog is allowed so the shortcut still closes it. */
        if (!open && document.querySelector('[aria-modal="true"]')) return;
        onOpenChange(!open);
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [open, onOpenChange]);

  const run = (action: () => void) => {
    onOpenChange(false);
    action();
  };

  return (
    <CommandDialog open={open} onOpenChange={onOpenChange}>
      <CommandInput placeholder="Jump to a screen or switch theme" />
      <CommandList>
        <CommandEmpty>No matching screen or theme.</CommandEmpty>
        {groups.map((group) => (
          <CommandGroup key={group.name} heading={group.name}>
            {group.items.map(({ to, label, icon: Icon }) => (
              <CommandItem
                key={to}
                value={`${group.name} ${label}`}
                onSelect={() => run(() => navigate(to))}
              >
                <Icon aria-hidden="true" />
                <span>{label}</span>
              </CommandItem>
            ))}
          </CommandGroup>
        ))}
        <CommandGroup heading="Color theme">
          {themes.map((item) => (
            <CommandItem
              key={item.id}
              value={`theme ${item.label}`}
              onSelect={() => run(() => setThemeId(item.id))}
            >
              <Palette aria-hidden="true" />
              <span>{item.label}</span>
              {item.id === themeId ? (
                <>
                  <Check className="ml-auto text-[var(--primary)]" aria-hidden="true" />
                  <span className="sr-only">(current)</span>
                </>
              ) : null}
            </CommandItem>
          ))}
        </CommandGroup>
      </CommandList>
    </CommandDialog>
  );
}
