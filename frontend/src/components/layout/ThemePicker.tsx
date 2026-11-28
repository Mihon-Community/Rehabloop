import { useTheme } from '@/app/themeStore';
import { isThemeId, themes, type ThemeDefinition } from '@/app/themes';
import { cn } from '@/lib/utils';
import { ChevronDown, Palette } from '@/components/icon';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { toast } from '@/components/ui/sonner';
import '@/styles/nav.css';

/** Overlapping lit spheres: surface, primary, accent of the theme preview. */
export function ThemeSwatch({
  colors,
  className,
}: {
  colors: ThemeDefinition['preview'];
  className?: string;
}) {
  return (
    <span className={cn('swatch-stack', className)} aria-hidden="true">
      {colors.map((color) => (
        <span
          key={color}
          className="swatch-sphere"
          style={{
            backgroundColor: color,
            backgroundImage:
              'radial-gradient(circle at 32% 28%, rgb(255 255 255 / 0.5), transparent 55%)',
          }}
        />
      ))}
    </span>
  );
}

/** Labelled radio menu built on the dropdown primitive (keyboard support built in). */
export function ThemePicker() {
  const { themeId, theme, setThemeId } = useTheme();

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          aria-label={`Color theme: ${theme.label}. Open theme picker`}
          className="icon-btn flex h-10 items-center gap-2 rounded-full border border-transparent bg-transparent px-3 text-sm font-semibold text-[var(--foreground)] hover:bg-[var(--accent)] data-[state=open]:bg-[var(--accent)] pointer-coarse:h-11"
        >
          <Palette className="size-4 text-[var(--primary)]" aria-hidden="true" />
          <span className="hidden max-w-28 truncate sm:inline">{theme.label}</span>
          <ThemeSwatch colors={theme.preview} className="hidden sm:inline-flex" />
          <ChevronDown className="hidden size-3.5 sm:block" aria-hidden="true" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-[300px]" aria-label="Color themes">
        <DropdownMenuLabel>Color theme</DropdownMenuLabel>
        <DropdownMenuRadioGroup
          value={themeId}
          onValueChange={(value) => {
            if (!isThemeId(value) || value === themeId) return;
            setThemeId(value);
            toast('Theme changed', { description: themes.find((t) => t.id === value)?.label });
          }}
        >
          {themes.map((item) => (
            <DropdownMenuRadioItem key={item.id} value={item.id} className="gap-3 py-2">
              <ThemeSwatch colors={item.preview} />
              <span className="min-w-0 flex-1">
                <span className="block text-sm font-semibold text-[var(--foreground)]">
                  {item.label}
                </span>
                <span className="block text-xs font-normal text-[var(--muted-foreground)]">
                  {item.description}
                </span>
              </span>
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
