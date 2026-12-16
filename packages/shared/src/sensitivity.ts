/**
 * Field sensitivity (domain model 5 and 20.1, ADR 0019 and 0021): which fields of the records the API returns hold
 * sensitive money, tagged so a role sees them only with the tag.
 *
 * Entities with a metadata definition (packages/shared/src/entities) carry the tags on their fields, and their records
 * here take the tags from there, so responses, exports and templates follow one source. Response records that are not
 * entities (summaries, curves, bills until they get a definition) are listed by hand.
 */
import { ACTIVITY_DEFINITION, ALLOCATION_DEFINITION, BOQ_ITEM_DEFINITION, sensitivityOf } from "./entities/index.js";

/** Sensitivity tags. A role's field visibility is the list of tags it sees. */
export const SENSITIVITY_TAGS = ["contract_money", "cost", "margin"] as const;
export type SensitivityTag = (typeof SENSITIVITY_TAGS)[number];

/**
 * What each tag covers, for the role screen. The tag's name is a label key; domain words are {label key}
 * placeholders, filled by withLabels.
 */
export const SENSITIVITY_HELP: Record<SensitivityTag, string> = {
  contract_money: "What the {customer} pays: {boq} rates and amounts, {contract} and {variation} values, {running_bill:many}, {receipt:many}, planned and earned value, cash in.",
  cost: "Internal cost: budget rates and amounts, budget cost of work, payments and cash out.",
  margin: "{contract} value minus cost, and net cash.",
};

/** A field's tag, fixed or chosen per row (a cash forecast line is contract money coming in and cost going out). */
export type FieldTag = SensitivityTag | ((row: Record<string, unknown>) => SensitivityTag);

const C = "contract_money" as const;
const K = "cost" as const;
const M = "margin" as const;
const byDirection: FieldTag = (row) => (row.direction === "out" ? K : C);

/**
 * Sensitive fields per record the API returns, by field name. A field whose value is an object or an array is hidden
 * whole. Fields not listed are not sensitive.
 */
export const SENSITIVE_FIELDS = {
  boq_item: sensitivityOf(BOQ_ITEM_DEFINITION),
  allocation: sensitivityOf(ALLOCATION_DEFINITION),
  contract_values: { original: C, approved: C, pending: C, rejected: C, revised: C },
  variation: { value: C, approvedValue: C },
  variation_line: { proposedRate: C, approvedRate: C, beforeRate: C, afterRate: C, value: C, approvedValue: C },
  measurement: { rate: C },
  purchase_request: { estimate: K },
  vendor_proposal: { amount: K, gstPercent: K, total: K },
  vendor_order: { amount: K, gst: K, total: K, invoiced: K, paid: K, outstanding: K },
  order_line: { rate: K, gstPercent: K, amount: K, gst: K, total: K },
  vendor_invoice: { amount: K, gst: K, total: K, paid: K, credited: K, outstanding: K },
  invoice_line: { rate: K, gstPercent: K, amount: K, gst: K, total: K },
  vendor_payment: { amount: K },
  expense: { amount: K },
  client_proposal: { amount: C, gst: C, total: C },
  proposal_line: { rate: C, gstPercent: C, amount: C, gst: C, total: C },
  client_order: { amount: C, billed: C, balance: C },
  client_invoice: { taxable: C, gstPercent: C, gst: C, total: C, payable: C, netPayable: C, received: C, outstanding: C },
  vendor_scope: { ordered: K, invoiced: K, budget: K },
  approval_request: { amount: C },
  /** A step of an approval workflow or request: the amount from which it applies is contract money (ADR 0019). */
  approval_step: { minAmount: C },
  payment_terms: { advanceAmount: C },
  bill: {
    claimedAmount: C,
    certifiedAmount: C,
    previousAmount: C,
    thisBillClaimed: C,
    thisBillCertified: C,
    retention: C,
    advanceRecovery: C,
    netPayable: C,
    received: C,
    outstanding: C,
    retentionReleases: C,
  },
  bill_line: { previousAmount: C, claimedAmount: C, certifiedAmount: C },
  receipt: { amount: C },
  item_position: { rate: C, value: C, plannedValue: C, reportedValue: C, certifiedValue: C },
  location_progress: { value: C, achievedValue: C, plannedValue: C },
  ai_progress: { value: C },
  progress_curve: { totalPlanned: C, totalAllocated: C, unplannedValue: C },
  progress_month: { planned: C, plannedCum: C, achieved: C, achievedCum: C },
  activity: sensitivityOf(ACTIVITY_DEFINITION),
  baseline: { plannedValue: C },
  cash_flow_period: { inflow: C, outflow: K, net: M, inflowForecastByBasis: C },
  cash_totals: { inflow: C, outflow: K },
  cash_forecast_line: { gross: byDirection, retention: byDirection, advanceRecovery: byDirection, received: byDirection, amount: byDirection },
  project_summary: { boqValue: C, allocatedValue: C, achievedValue: C },
  period_summary: { planValue: C, targetValue: C, achievedValue: C },
  period_row: { rate: C, budgetRate: K },
  money_position: { contractValue: C, workDone: C, billed: C, certified: C, received: C, receivable: C, retentionHeld: C, paid: K, netCash: M },
  portfolio_cash_month: {
    inflowBaseline: C,
    inflowBaselineCum: C,
    inflowActual: C,
    inflowActualCum: C,
    inflowForecast: C,
    inflowForecastCum: C,
    outflowBaseline: K,
    outflowBaselineCum: K,
    outflowActual: K,
    outflowActualCum: K,
    outflowForecast: K,
    outflowForecastCum: K,
  },
  cost_risk: { budgetTotal: K, budgetOfWorkDone: K, costToDate: K, costOverrun: K, costOverrunPercent: K },
  period_target_point: { targetValue: C, achievedBeforeValue: C, targetCumValue: C },
} as const satisfies Record<string, Record<string, FieldTag>>;

export type SensitiveEntity = keyof typeof SENSITIVE_FIELDS;

const tagOf = (tag: FieldTag, row: Record<string, unknown>): SensitivityTag => (typeof tag === "function" ? tag(row) : tag);

/** The row with every field the visible tags do not cover set to null. Returns the same row when nothing is hidden. */
export function redactRow<T>(entity: SensitiveEntity, row: T, visible: readonly SensitivityTag[]): T {
  if (row === null || typeof row !== "object" || Array.isArray(row)) return row;
  const r = row as Record<string, unknown>;
  let out: Record<string, unknown> | null = null;
  for (const [field, tag] of Object.entries(SENSITIVE_FIELDS[entity]) as [string, FieldTag][]) {
    if (!(field in r) || r[field] === null || visible.includes(tagOf(tag, r))) continue;
    out ??= { ...r };
    out[field] = null;
  }
  return (out ?? row) as T;
}

/** Whether a role with these tags sees the field. */
export function seesField(entity: SensitiveEntity, field: string, visible: readonly SensitivityTag[], row: Record<string, unknown> = {}): boolean {
  const tag = (SENSITIVE_FIELDS[entity] as Record<string, FieldTag>)[field];
  return tag === undefined || visible.includes(tagOf(tag, row));
}

/**
 * Where in a response the sensitive records are: a path to an entity. Paths are dot-separated property names; a
 * name ending in [] is an array whose elements are visited; "" is the response itself and "[]" its elements.
 * For example { "[]": "bill", "[].lines[]": "bill_line" }.
 */
export type RedactionSpec = Record<string, SensitiveEntity>;

/** Applies a redaction spec to a response. Parents are visited before children, so a hidden object is not walked into. */
export function redact<T>(value: T, spec: RedactionSpec, visible: readonly SensitivityTag[]): T {
  if (SENSITIVITY_TAGS.every((t) => visible.includes(t))) return value;
  let out: unknown = value;
  const paths = Object.keys(spec).sort((a, b) => depth(a) - depth(b));
  for (const path of paths) out = at(out, segments(path), (row) => redactRow(spec[path]!, row, visible));
  return out as T;
}

const segments = (path: string) => (path === "" ? [] : path.replace(/^\[\]/, "$[]").split("."));
const depth = (path: string) => segments(path).length + (path.endsWith("[]") ? 0.5 : 0);

/** Rebuilds `value` with `fn` applied at the path. */
function at(value: unknown, segs: string[], fn: (row: unknown) => unknown): unknown {
  if (value === null || value === undefined) return value;
  if (!segs.length) return fn(value);
  const [head, ...rest] = segs as [string, ...string[]];
  const isArray = head.endsWith("[]");
  const name = isArray ? head.slice(0, -2) : head;
  const apply = (v: unknown) => (isArray ? (Array.isArray(v) ? v.map((e) => at(e, rest, fn)) : v) : at(v, rest, fn));
  if (name === "$") return apply(value);
  if (typeof value !== "object" || Array.isArray(value)) return value;
  const obj = value as Record<string, unknown>;
  if (!(name in obj)) return value;
  return { ...obj, [name]: apply(obj[name]) };
}
