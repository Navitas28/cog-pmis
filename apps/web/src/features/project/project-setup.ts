import { GAP_ACTION_NOUN, GAP_ACTION_TEXT, GAP_ACTIONS, type GapArea, type GapRuleKey, withLabels } from "@pmis/shared";
import type { ProjectSetup } from "./home-types";

/** The id of the Project setup widget, for links that scroll to it. */
export const PROJECT_SETUP_ID = "project-setup";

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
  /** The coloured counts above the bar; null leaves a count of zero out. */
  counts: {
    /** Red: "4 to fix before BOQ approval, running bills and progress updates". */
    blocking: string | null;
    /** Amber: "3 warnings". */
    warnings: string | null;
    /** Green: "1 check passed". */
    passed: string | null;
  };
  /** What the colours mean: red stops actions while a red item is open, else only warnings are left. */
  guidance: string;
  /** The bar: "1 of 8 checks passed" and its fill, over the checks that apply to the project now. */
  progress: { label: string; percent: number };
  groups: { area: GapArea; title: string; items: SetupItem[] }[];
  /** The rules with nothing open that apply to the project, so the counts add up to the total. */
  passed: { rule: GapRuleKey; message: string }[];
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** "A", "A and B", "A, B and C". */
const list = (parts: string[]) => (parts.length < 2 ? parts.join("") : `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}`);

/**
 * What the "Project setup" widget shows (ADR 0023, 0026), from the project home's setup payload. Null hides the widget:
 * when the role sees no gap rule, and once nothing is missing, so a complete project's overview stays as it was.
 */
export function setupView(setup: ProjectSetup | null, L: Label): SetupView | null {
  if (!setup || setup.done >= setup.total) return null;
  const label = (key: string, form: "one" | "many") => L(key, form);
  const open = setup.groups.flatMap((g) => g.gaps);
  const blocking = open.filter((x) => x.severity === "blocking");
  const warnings = open.length - blocking.length;
  // Every action the red items stop, once, in the catalogue's order; actions with the same phrase read once.
  const stopped = GAP_ACTIONS.filter((a) => blocking.some((x) => x.blocks.includes(a))).map((a) => GAP_ACTION_NOUN[a]);
  const stops = list([...new Set(stopped)]);
  return {
    counts: {
      blocking: blocking.length ? withLabels(`${blocking.length} to fix${stops ? ` before ${stops}` : ""}`, label) : null,
      warnings: warnings ? plural(warnings, "warning", "warnings") : null,
      passed: setup.done ? plural(setup.done, "check passed", "checks passed") : null,
    },
    guidance: blocking.length
      ? "Red items stop actions until you fix them. Amber items are warnings."
      : "Nothing blocks work. The warnings below make figures more complete.",
    progress: { label: `${setup.done} of ${setup.total} checks passed`, percent: Math.round((setup.done / setup.total) * 100) },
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
    passed: setup.passed,
  };
}

/**
 * The "Setup incomplete" pill on the project header: the open blocking gaps the role can see, counted as on the
 * portfolio badge (one per rule), with its tooltip. Null hides it: nothing blocking is open, or the role sees no gap.
 */
export function setupBadge(setup: ProjectSetup | null, L: Label): { count: number; title: string } | null {
  if (!setup) return null;
  const count = new Set(setup.groups.flatMap((g) => g.gaps.filter((x) => x.severity === "blocking").map((x) => x.rule))).size;
  return count ? { count, title: withLabels(`${count} to fix: see {project} setup`, (k, f) => L(k, f)) } : null;
}
