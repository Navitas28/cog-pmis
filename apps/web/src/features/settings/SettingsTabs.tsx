import type { ModuleKey } from "@pmis/shared";
import { Link, useMatchRoute } from "@tanstack/react-router";
import { segmentedItem, segmentedTrack } from "@/components/ui";
import { useAccess } from "@/features/auth/session";
import { inSentence, useLabels } from "@/lib/labels";

export interface SettingsTab {
  to: string;
  label: string;
  /** The module whose view the section needs, as the API checks for what the section reads. */
  module: ModuleKey;
  fuzzy?: boolean;
}

/**
 * The company settings sections the signed-in role may view, in order. A section the role may view but not edit
 * opens read-only. Empty when the role may view none, so the sidebar leaves the settings out.
 */
export function useSettingsTabs(): SettingsTab[] {
  const L = useLabels();
  const { can } = useAccess();
  const tabs: SettingsTab[] = [
    { to: "/settings", label: "General", module: "settings" },
    { to: "/settings/users", label: L("user", "many"), module: "users" },
    { to: "/settings/roles", label: L("role", "many"), module: "users", fuzzy: true },
    { to: "/settings/parties", label: L("party", "many"), module: "projects", fuzzy: true },
    { to: "/settings/integrations", label: "Integrations", module: "integrations" },
    { to: "/settings/approvals", label: "Approvals", module: "settings" },
    { to: "/settings/home", label: "Home screens", module: "settings" },
    { to: "/settings/stages", label: `${L("progress")} ${inSentence(L("stage", "many"))}`, module: "settings" },
  ];
  return tabs.filter((t) => can(t.module, "view"));
}

/** Sections of the company settings screen, one route each so a section can be linked to. */
export function SettingsTabs() {
  const matchRoute = useMatchRoute();
  const tabs = useSettingsTabs();
  return (
    <nav aria-label="Settings sections" className={segmentedTrack}>
      {tabs.map((t) => {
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
