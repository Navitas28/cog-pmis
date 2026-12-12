import { Link, useMatchRoute } from "@tanstack/react-router";
import { segmentedItem, segmentedTrack } from "@/components/ui";

const TABS = [
  { to: "/settings", label: "General" },
  { to: "/settings/integrations", label: "Integrations" },
  { to: "/settings/approvals", label: "Approvals" },
] as const;

/** Sections of the company settings screen, one route each so a section can be linked to. */
export function SettingsTabs() {
  const matchRoute = useMatchRoute();
  return (
    <nav aria-label="Settings sections" className={segmentedTrack}>
      {TABS.map((t) => {
        const active = !!matchRoute({ to: t.to });
        return (
          <Link
            key={t.to}
            to={t.to}
            aria-current={active ? "page" : undefined}
            className={segmentedItem(active)}
          >
            {t.label}
          </Link>
        );
      })}
    </nav>
  );
}
