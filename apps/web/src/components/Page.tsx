import { Menu } from "lucide-react";
import { type ReactNode, useContext } from "react";
import { useMe } from "@/features/auth/session";
import { NotificationBell } from "@/features/collaboration/notifications-ui";
import { GuideButton } from "@/features/help/GuideButton";
import { cn } from "@/lib/cn";
import { MobileNavContext } from "./AppShell";

/** Page frame: white title bar with a bottom border and the user avatar, then padded content. */
/** titleAside: a small badge beside the title, outside the heading so the heading stays the page name. */
export function Page({ title, titleAside, subtitle, actions, children, wide }: { title: ReactNode; titleAside?: ReactNode; subtitle?: ReactNode; actions?: ReactNode; children: ReactNode; wide?: boolean }) {
  const openMenu = useContext(MobileNavContext);
  return (
    <div className="min-h-full">
      {/* On a phone the page's actions take a row of their own under the title, so the title is never cut to a letter. */}
      <header className="sticky top-0 z-10 flex min-h-[5.25rem] flex-wrap items-center justify-between gap-x-4 gap-y-3 border-b border-line bg-white px-4 py-4 md:flex-nowrap md:px-8">
        {openMenu && (
          <button
            type="button"
            onClick={openMenu}
            aria-label="Open menu"
            className="-ml-1 -mr-2 grid size-10 shrink-0 place-items-center rounded-xl text-slate-600 hover:bg-slate-50 hover:text-ink"
          >
            <Menu className="size-6" strokeWidth={1.75} />
          </button>
        )}
        <div className="min-w-0 max-md:flex-1">
          {titleAside ? (
            <div className="flex min-w-0 items-center gap-3">
              <h1 className="truncate text-xl font-semibold text-ink md:text-2xl">{title}</h1>
              <div className="shrink-0">{titleAside}</div>
            </div>
          ) : (
            <h1 className="truncate text-xl font-semibold text-ink md:text-2xl">{title}</h1>
          )}
          {subtitle && <p className="mt-0.5 line-clamp-2 text-sm text-muted">{subtitle}</p>}
        </div>
        <div className="flex shrink-0 items-center gap-3 max-md:contents">
          {actions && <div className="flex items-center gap-3 max-md:order-last max-md:basis-full max-md:flex-wrap">{actions}</div>}
          <div className="flex shrink-0 items-center gap-3">
            <GuideButton />
            <NotificationBell />
            <UserAvatar />
          </div>
        </div>
      </header>
      <div className={cn("space-y-6 px-4 py-5 md:px-8 md:py-7", !wide && "max-w-[90rem]")}>{children}</div>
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
