/**
 * Data gaps (plan "project import and data gaps", B1): what a project is missing, computed from live data by gap rules
 * in the API, never stored. A gap shows on every screen of its areas; a blocking gap also refuses the actions it names
 * (GapsService.require answers 409 with the body DataGapConflict).
 *
 * This file is the catalogue of rules: their fixed keys, severity, areas, the actions they block, who may see them,
 * their message, their passed text and their fix link. The API holds one count query per rule key; the web renders from the same entries.
 * Domain words are {label key} placeholders filled by withLabels; {count} is the number of records the gap covers, and
 * {name} the name of the one record a project-wide gap is about (the active baseline), given by the rule.
 *
 * A rule may also not apply to a project yet (the active baseline's value, while nothing allocated carries value): it is
 * then neither open nor passed, and is left out of the passed checks and their total, so a check only reads as passed
 * when it is really true.
 */
import { z } from "zod";
import { type Access, can, type ModuleKey, sees } from "./access.js";
import { withLabels, withLabelsAndName } from "./labels.js";
import { type SensitivityTag } from "./sensitivity.js";

/** blocking: refuses the actions it names until fixed. warning: a figure is incomplete or an assumption was made; nothing is blocked (ADR 0026). */
export const GAP_SEVERITIES = ["blocking", "warning"] as const;
export type GapSeverity = (typeof GAP_SEVERITIES)[number];

/** Screens a gap shows on. The web asks for the gaps of one area per page. */
export const GAP_AREAS = ["project", "locations", "boq", "schedule", "progress", "periods", "bills", "cash", "position"] as const;
export type GapArea = (typeof GAP_AREAS)[number];

/** Actions a blocking gap can refuse (the hard stops). B2 calls GapsService.require with one of them. */
export const GAP_ACTIONS = ["boq_submit", "bill_create", "bill_submit", "progress_record", "baseline_save"] as const;
export type GapAction = (typeof GAP_ACTIONS)[number];

/**
 * The area whose page holds each action's button. A rule that blocks an action always shows in that area, so the page
 * can tell from its own gaps whether the button is blocked.
 */
export const GAP_ACTION_AREA: Record<GapAction, GapArea> = {
  boq_submit: "boq",
  bill_create: "bills",
  bill_submit: "bills",
  progress_record: "progress",
  baseline_save: "schedule",
};

/** What each action does, to finish "To ..., first fix these:". */
export const GAP_ACTION_TEXT: Record<GapAction, string> = {
  boq_submit: "submit the {boq} for approval",
  bill_create: "create a {running_bill}",
  bill_submit: "submit a {running_bill}",
  progress_record: "record a {progress_entry}",
  baseline_save: "save a {baseline}",
};

/**
 * Each action as a short noun phrase, to finish "4 to fix before ...". Actions with the same phrase (creating and
 * submitting a running bill) read once.
 */
export const GAP_ACTION_NOUN: Record<GapAction, string> = {
  boq_submit: "{boq} approval",
  bill_create: "{running_bill:many}",
  bill_submit: "{running_bill:many}",
  progress_record: "{progress_entry:many}",
  baseline_save: "a new {baseline}",
};

export const GAP_RULE_KEYS = [
  "boq_item_no_rate",
  "boq_item_no_quantity",
  "boq_item_no_unit",
  "contract_no_customer",
  "activity_pending_link",
  "no_baseline",
  "baseline_no_value",
  "calendar_no_holidays",
  "location_no_allocations",
] as const;
export type GapRuleKey = (typeof GAP_RULE_KEYS)[number];

/**
 * The rules whose message names the one record the gap is about with {name}: their entry says `named: true`, and
 * their gap rule in the API must answer the name with its count (the compiler holds both to this list).
 */
export type NamedGapRuleKey = "baseline_no_value";

/**
 * The records a guarded action touches, passed to GapsService.require so the rules about those
 * records count only them: progress on an item with a unit is never stopped because another item lacks one (ADR 0026).
 * Rules about the BOQ items (rate, quantity, unit) narrow by boqItemIds; project-wide rules (customer) ignore the scope.
 * Leave a field out to check the whole project.
 */
export interface GapScope {
  boqItemIds?: readonly string[];
}

/** Where the fix is: a page of the project (path below /projects/:projectId) with search params that filter it. */
export interface GapFix {
  path: string;
  search: Record<string, string>;
  /** Link text, with {label key} placeholders. */
  label: string;
}

export interface GapRuleDef<K extends GapRuleKey = GapRuleKey> {
  key: K;
  severity: GapSeverity;
  areas: readonly GapArea[];
  /** Actions refused while the gap is open. Only blocking rules block, and every blocking rule blocks something. */
  blocks: readonly GapAction[];
  /** The module a role must view to see the gap. */
  module: ModuleKey;
  /** The sensitivity tag a role must see to see the gap (rules about money fields). */
  needs?: SensitivityTag;
  /** Whether the message names the one record the gap is about ({name}): true exactly for NamedGapRuleKey. */
  named: K extends NamedGapRuleKey ? true : false;
  /** Message for one record and for several, with {count}, {label key} and, for a named rule, {name} placeholders. */
  message: { one: string; many: string };
  /** What the rule says once nothing is open, with {label key} placeholders: "Every {boq_item} has a rate". */
  passed: string;
  fix: GapFix;
}

export const GAP_RULES: { [K in GapRuleKey]: GapRuleDef<K> } = {
  boq_item_no_rate: {
    key: "boq_item_no_rate",
    named: false,
    severity: "blocking",
    areas: ["boq", "schedule", "bills", "cash", "position"],
    blocks: ["boq_submit", "bill_create", "bill_submit", "baseline_save"],
    module: "boq",
    needs: "contract_money",
    message: { one: "{count} {boq_item} has no rate", many: "{count} {boq_item:many} have no rate" },
    passed: "Every {boq_item} has a rate",
    fix: { path: "/boq", search: { missing: "rate" }, label: "Add rates" },
  },
  boq_item_no_quantity: {
    key: "boq_item_no_quantity",
    named: false,
    severity: "blocking",
    areas: ["boq", "progress", "bills", "cash", "position"],
    blocks: ["boq_submit", "bill_create", "bill_submit", "progress_record"],
    module: "boq",
    message: { one: "{count} {boq_item} has no quantity", many: "{count} {boq_item:many} have no quantity" },
    passed: "Every {boq_item} has a quantity",
    fix: { path: "/boq", search: { missing: "quantity" }, label: "Add quantities" },
  },
  boq_item_no_unit: {
    key: "boq_item_no_unit",
    named: false,
    severity: "blocking",
    areas: ["boq", "progress", "bills", "cash", "position"],
    blocks: ["boq_submit", "bill_create", "bill_submit", "progress_record"],
    module: "boq",
    message: { one: "{count} {boq_item} has no {measure_unit}", many: "{count} {boq_item:many} have no {measure_unit}" },
    passed: "Every {boq_item} has a {measure_unit}",
    fix: { path: "/boq", search: { missing: "unit" }, label: "Add {measure_unit:many}" },
  },
  contract_no_customer: {
    key: "contract_no_customer",
    named: false,
    severity: "blocking",
    areas: ["project", "bills", "cash"],
    blocks: ["bill_create", "bill_submit"],
    module: "projects",
    message: { one: "{count} {contract} has no {customer}", many: "{count} {contract:many} have no {customer}" },
    passed: "Every {contract} has a {customer}",
    fix: { path: "/settings", search: { section: "customer" }, label: "Set the {customer}" },
  },
  activity_pending_link: {
    key: "activity_pending_link",
    named: false,
    severity: "warning",
    areas: ["schedule", "progress"],
    blocks: [],
    module: "schedule",
    message: {
      one: "{count} {activity} names work that has no {allocation} yet",
      many: "{count} {activity:many} name work that has no {allocation} yet",
    },
    passed: "Every {activity} is linked to its work",
    fix: { path: "/schedule", search: { linked: "pending" }, label: "Allocate the work" },
  },
  no_baseline: {
    key: "no_baseline",
    named: false,
    severity: "warning",
    areas: ["schedule", "progress", "periods", "cash"],
    blocks: [],
    module: "schedule",
    message: { one: "The {project} has no {baseline}", many: "The {project} has no {baseline}" },
    passed: "The {project} has a {baseline}",
    fix: { path: "/schedule", search: {}, label: "Save a {baseline}" },
  },
  /**
   * The active baseline was frozen with no planned value while the project's allocations now carry value (a schedule
   * imported before its items were priced and assigned). Planned progress, the S-curve and the status have nothing to
   * weigh by until a new baseline is saved. It does not apply until the project has a plan (an active baseline with
   * dated activities) and allocated value, so a project still missing rates or allocations sees those gaps, not this
   * one as well, and never reads it as passed.
   */
  baseline_no_value: {
    key: "baseline_no_value",
    named: true,
    severity: "warning",
    areas: ["schedule"],
    blocks: [],
    module: "schedule",
    message: { one: "{name} has no value", many: "{name} has no value" },
    passed: "The {baseline} carries the planned value",
    fix: { path: "/schedule", search: {}, label: "Save a {baseline}" },
  },
  calendar_no_holidays: {
    key: "calendar_no_holidays",
    named: false,
    severity: "warning",
    areas: ["schedule"],
    blocks: [],
    module: "schedule",
    message: { one: "The working calendar has no holidays", many: "The working calendar has no holidays" },
    passed: "The working calendar has holidays",
    fix: { path: "/settings", search: {}, label: "Add holidays" },
  },
  location_no_allocations: {
    key: "location_no_allocations",
    named: false,
    severity: "warning",
    areas: ["locations", "boq"],
    blocks: [],
    module: "locations",
    message: { one: "{count} {location} has no {allocation:many}", many: "{count} {location:many} have no {allocation:many}" },
    passed: "Every {location} has {allocation:many}",
    fix: { path: "/locations", search: { allocations: "none" }, label: "Allocate {boq_item:many}" },
  },
};

/** Whether a role sees a rule's gap: it views the rule's module and sees the rule's sensitivity tag (rules about money fields). */
export function seesGap(access: Pick<Access, "permissions" | "fields"> | null | undefined, rule: GapRuleKey): boolean {
  const def = GAP_RULES[rule];
  return can(access, def.module, "view") && (!def.needs || sees(access, def.needs));
}

/** One open gap of a project, as GET /projects/:projectId/gaps returns it. Texts come resolved with the project's labels. */
export const dataGap = z.object({
  rule: z.enum(GAP_RULE_KEYS),
  severity: z.enum(GAP_SEVERITIES),
  areas: z.array(z.enum(GAP_AREAS)),
  blocks: z.array(z.enum(GAP_ACTIONS)),
  /** Records the gap covers (1 for project-wide gaps such as no baseline). Always more than 0. */
  count: z.number().int().positive(),
  message: z.string(),
  fix: z.object({ path: z.string(), search: z.record(z.string(), z.string()), label: z.string() }),
});
export type DataGap = z.infer<typeof dataGap>;

/** GET /api/v1/projects/:projectId/gaps?area= - blocking gaps first. */
export const dataGapList = z.object({ gaps: z.array(dataGap) });
export type DataGapList = z.infer<typeof dataGapList>;

/** The `code` of a 409 answer refused for data gaps. */
export const DATA_GAPS_CONFLICT = "data_gaps";

/** Body of the 409 GapsService.require answers with: a sentence for people, the action and the gaps that block it. */
export const dataGapConflict = z.object({
  code: z.literal(DATA_GAPS_CONFLICT),
  message: z.string(),
  action: z.enum(GAP_ACTIONS),
  gaps: z.array(dataGap),
});
export type DataGapConflict = z.infer<typeof dataGapConflict>;

type Label = (key: string, form: "one" | "many") => string;

/** A rule's message for a count, with the labels filled in: "3 BOQ items have no rate". `name` fills {name} of a named rule ("Baseline 1 has no value"). */
export function gapMessage(rule: GapRuleKey, count: number, label: Label, name?: string): string {
  const m = GAP_RULES[rule].message;
  return withLabelsAndName((count === 1 ? m.one : m.many).replace("{count}", String(count)), label, name ?? "");
}

/** "a employer" reads "an employer": a company's own word for a label may start with a vowel. "u" is left out ("a unit"). */
const withArticles = (text: string) => text.replace(/\b([Aa]) (?=[aeio])/g, "$1n ");

/** A rule's passed text with the labels filled in: "Every BOQ item has a rate". */
export function gapPassedMessage(rule: GapRuleKey, label: Label): string {
  return withArticles(withLabels(GAP_RULES[rule].passed, label));
}

/** The sentence of a refused action: "To create a running bill, first fix these: 3 BOQ items have no rate." */
export function gapConflictMessage(action: GapAction, gaps: readonly Pick<DataGap, "message">[], label: Label): string {
  return `${withLabels(`To ${GAP_ACTION_TEXT[action]}, first fix these:`, label)} ${gaps.map((g) => g.message).join("; ")}.`;
}
