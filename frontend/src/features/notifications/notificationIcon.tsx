import { ClipboardCheck, Palette, Video } from '@/components/icon';
import type { NotificationKind } from '@/app/notificationsStore';

const ICONS = { record: ClipboardCheck, theme: Palette, camera: Video } as const;

export function NotificationIcon({ kind }: { kind: NotificationKind }) {
  const Icon = ICONS[kind];
  return (
    <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-[var(--accent)] text-[var(--primary)]">
      <Icon className="size-4" aria-hidden="true" />
    </span>
  );
}
