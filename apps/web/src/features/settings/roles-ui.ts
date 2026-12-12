import { MODULES, SENSITIVITY_TAGS } from "@pmis/shared";
import type { RoleView } from "@/lib/types";

export const ROLES_QUERY = ["roles"] as const;
export const MEMBERS_QUERY = ["members"] as const;

/** One line about what a role may do: modules it works in and the money it sees. */
export function roleSummary(r: Pick<RoleView, "permissions" | "fields" | "allProjects">, label: (key: string, form?: "one" | "many") => string): string {
  const modules = MODULES.filter((m) => r.permissions[m.key]?.length).length;
  const changes = MODULES.filter((m) => r.permissions[m.key]?.some((a) => a !== "view")).length;
  const money = SENSITIVITY_TAGS.filter((t) => r.fields.includes(t)).map((t) => label(t).toLowerCase());
  return [
    `Views ${modules} of ${MODULES.length} areas, changes ${changes}`,
    money.length ? `sees ${money.join(", ")}` : "no rates or amounts",
    r.allProjects ? `every ${label("project").toLowerCase()}` : null,
  ]
    .filter(Boolean)
    .join(" · ");
}
