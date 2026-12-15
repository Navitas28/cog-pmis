import type { ModuleKey } from "@pmis/shared";
import { Link, useMatchRoute } from "@tanstack/react-router";
import { segmentedItem, segmentedTrack } from "@/components/ui";
import { useAccess } from "@/features/auth/session";
import { inSentence, useLabels } from "@/lib/labels";

/** Sections of the company settings screen, one route each so a section can be linked to. */
export function SettingsTabs() {
  const matchRoute = useMatchRoute();
  const L = useLabels();
  const { can } = useAccess();
  const tabs: { to: string; label: string; module?: ModuleKey; fuzzy?: boolean }[] = [
    { to: "/settings", label: "General" },
    { to: "/settings/users", label: L("user", "many"), module: "users" },
    { to: "/settings/roles", label: L("role", "many"), module: "users", fuzzy: true },
    { to: "/settings/parties", label: L("party", "many"), module: "projects", fuzzy: true },
    { to: "/settings/integrations", label: "Integrations" },
    { to: "/settings/approvals", label: "Approvals" },
    { to: "/settings/home", label: "Home screens" },
    { to: "/settings/stages", label: `${L("progress")} ${inSentence(L("stage", "many"))}`, module: "settings" },
  ];
  return (
    <nav aria-label="Settings sections" className={segmentedTrack}>
      {tabs
        .filter((t) => !t.module || can(t.module, "view"))
        .map((t) => {
          const active = !!matchRoute({ to: t.to, fuzzy: t.fuzzy });
          return (
            <Link key={t.to} to={t.to} aria-current={active ? "page" : undefined} className={segmentedItem(active)}>
              {t.label}
            </Link>
          );
        })}
    </nav>
  );
}
