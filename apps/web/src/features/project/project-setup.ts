import { GAP_ACTION_TEXT, type GapArea, type GapRuleKey, withLabels } from "@pmis/shared";
import type { ProjectSetup } from "./home-types";

type Label = (key: string, form?: "one" | "many" | "short") => string;

/** The words of each area, as the group title. Domain words come from the label helper. */
const AREA_TITLE: Record<GapArea, (L: Label) => string> = {
  project: (L) => L("project"),
  locations: (L) => L("location", "many"),
  boq: (L) => L("boq"),
  schedule: () => "Schedule",
  progress: () => "Progress",
  periods: (L) => L("period", "many"),
  bills: (L) => L("running_bill", "many"),
  cash: (L) => L("cash_flow"),
  position: (L) => L("item_position"),
};

export interface SetupItem {
  rule: GapRuleKey;
  message: string;
  blocking: boolean;
  /** What a blocking gap stops ("Blocks: create a running bill, ..."); null for a warning. */
  blocks: string | null;
  /** A route below the project, with the search params that filter it to the records to fix. */
  fix: { to: string; search: Record<string, string>; label: string };
}

export interface SetupView {
  done: number;
  total: number;
  percent: number;
  /** "6 of 8 done · 1 blocking". */
  summary: string;
  groups: { area: GapArea; title: string; items: SetupItem[] }[];
}

/**
 * What the "Project setup" widget shows (ADR 0023, 0026), from the project home's setup payload. Null hides the widget:
 * when the role sees no gap rule, and once nothing is missing, so a complete project's overview stays as it was.
 */
export function setupView(setup: ProjectSetup | null, L: Label): SetupView | null {
  if (!setup || setup.done >= setup.total) return null;
  const label = (key: string, form: "one" | "many") => L(key, form);
  const blocking = setup.groups.reduce((n, g) => n + g.gaps.filter((x) => x.severity === "blocking").length, 0);
  return {
    done: setup.done,
    total: setup.total,
    percent: Math.round((setup.done / setup.total) * 100),
    summary: `${setup.done} of ${setup.total} done${blocking ? ` · ${blocking} blocking` : ""}`,
    groups: setup.groups.map((g) => ({
      area: g.area,
      title: AREA_TITLE[g.area](L),
      items: g.gaps.map((x) => ({
        rule: x.rule,
        message: x.message,
        blocking: x.severity === "blocking",
        blocks: x.blocks.length ? withLabels(`Blocks: ${x.blocks.map((a) => GAP_ACTION_TEXT[a]).join(", ")}`, label) : null,
        fix: { to: `/projects/$projectId${x.fix.path}`, search: x.fix.search, label: x.fix.label },
      })),
    })),
  };
}
