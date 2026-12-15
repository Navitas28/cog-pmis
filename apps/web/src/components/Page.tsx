import type { ReactNode } from "react";
import { useMe } from "@/features/auth/session";
import { NotificationBell } from "@/features/collaboration/notifications-ui";
import { GuideButton } from "@/features/help/GuideButton";
import { cn } from "@/lib/cn";

/** Page frame: white title bar with a bottom border and the user avatar, then padded content. */
/** titleAside: a small badge beside the title, outside the heading so the heading stays the page name. */
export function Page({ title, titleAside, subtitle, actions, children, wide }: { title: ReactNode; titleAside?: ReactNode; subtitle?: ReactNode; actions?: ReactNode; children: ReactNode; wide?: boolean }) {
  return (
    <div className="min-h-full">
      <header className="sticky top-0 z-10 flex min-h-[5.25rem] items-center justify-between gap-4 border-b border-line bg-white px-8 py-4">
        <div className="min-w-0">
          {titleAside ? (
            <div className="flex min-w-0 items-center gap-3">
              <h1 className="truncate text-2xl font-semibold text-ink">{title}</h1>
              <div className="shrink-0">{titleAside}</div>
            </div>
          ) : (
            <h1 className="truncate text-2xl font-semibold text-ink">{title}</h1>
          )}
          {subtitle && <p className="mt-0.5 line-clamp-2 text-sm text-muted">{subtitle}</p>}
        </div>
        <div className="flex shrink-0 items-center gap-3">
          {actions}
          <GuideButton />
          <NotificationBell />
          <UserAvatar />
        </div>
      </header>
      <div className={cn("space-y-6 px-8 py-7", !wide && "max-w-[90rem]")}>{children}</div>
    </div>
  );
}

function UserAvatar() {
  const { data: me } = useMe();
  const initials = me?.identity?.name
    .split(" ")
    .map((w) => w[0])
    .slice(0, 2)
    .join("");
  return (
    <div className="grid size-11 place-items-center rounded-full border border-line bg-white text-sm font-semibold text-brand-700" title={me?.identity?.name}>
      {initials}
    </div>
  );
}
