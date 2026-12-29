import { can, CLIENT_INVOICE_STATUSES, CLIENT_ORDER_STATUSES, decimal, formatMoneyShort, inSentence, PAYMENT_STATUSES, PURCHASE_REQUEST_STATUSES, sees, type SensitivityTag, SYSTEM_ROLE_KEYS, VENDOR_INVOICE_STATUSES, VENDOR_ORDER_STATUSES } from "@pmis/shared";
import type { Known, OpResult, Row, Step } from "../../core/pack";
import { COST_WIDGET_HIDDEN, type PmisContext } from "./operations";

/**
 * The dictionary: what the site already lists or works out, by the words people use for it. A question is answered
 * from it, without a model, only when every word is understood: one subject, its filters, a project and filler. One
 * word more ("why", "not", a person's name) and it goes to the model instead of being half answered.
 */
interface Entry {
  id: string;
  /** Ways to name the subject. Singular and plural are the same. */
  words: string[];
  /** Label key of the rows: the company's own word for them is understood too, and used in the answer. */
  label?: string;
  op: string;
  args?: Step["args"] | ((ctx: PmisContext) => Step["args"]);
  /** project: about one, asked for when none is known. every: all of them unless one is named. screen: the one on screen, else all. none: not about projects. */
  scope: "project" | "every" | "screen" | "none" | ((ctx: PmisContext) => "project" | "every");
  /** Words that narrow the subject: how the answer calls it, the ways to say it, and what it means to the operation. */
  filters?: [shown: string, words: string[], args: Step["args"] | ((ctx: PmisContext) => Step["args"])][];
  /** The answer is an amount of this kind: a role that sees none of them is told so at once. */
  needs?: SensitivityTag[];
  /** Words that add nothing with this subject, though they might with another. */
  filler?: string[];
  /** One row in a list. */
  line?: (row: Row) => string;
  /** The amount of each row, a column or worked out from it, totalled under a list. */
  worth?: string | ((row: Row) => Row[string]);
  /** The answer, where a list with its count is not it. */
  say?: (ctx: PmisContext, result: OpResult) => string;
}

const LIST = 10;
/** Words that ask for the amounts a list shows anyway. */
const VALUE = ["value", "worth", "amount", "cost", "impact", "their", "and", "much", "how"];
export const lower = (ctx: PmisContext, key: string, n = 2) => inSentence(ctx.label(key, n === 1 ? "one" : "many"));
/** First rows as bullets; the table under the answer holds them all. */
export const bullets = (rows: Row[], line: (r: Row) => string) => rows.slice(0, LIST).map((r) => `- ${line(r)}`).join("\n") + (rows.length > LIST ? `\n\nThe table lists all ${rows.length}.` : "");
const facts = <T>(r: OpResult) => r.facts as T;
const by = (r: Row, key = "due") => (r[key] ? `, due ${r[key]}` : "");
const owner = (r: Row) => (r.owner ? `, ${r.owner}` : ", no owner");
const late = (r: Row) => (r.overdue === "yes" ? " (**overdue**)" : "");

/** An amount as the screens show it. Null is never zero: it is hidden from this role or not recorded. */
const rupees = (v: unknown) => (v === null || v === undefined ? "an amount not recorded or not shown to you" : formatMoneyShort(Number(v)));

/** Parts of a line that have a value, so a list does not repeat what is missing on every row. */
const parts = (...p: (string | false | null | undefined)[]) => p.filter(Boolean).join(", ");
const amount = (v: unknown, after = "") => v !== null && v !== undefined && `${rupees(v)}${after}`;

export function statusLine(r: Row): string {
  const gap = r.gap_points === null ? "" : `, ${Math.abs(Number(r.gap_points))} points ${Number(r.gap_points) < 0 ? "behind" : "ahead of"} plan`;
  return `**${r.project}** is **${String(r.status).toLowerCase()}**: ${r.achieved_percent}% achieved${r.planned_percent === null ? "" : ` against ${r.planned_percent}% planned${gap}`}`;
}

const yesterday = (ctx: PmisContext) => new Date(Date.parse(ctx.today) - 86_400_000).toISOString().slice(0, 10);
/** Purchase, vendor and client documents: one entry each, all alike. */
const commercial = (record: string, words: string[], statuses: readonly string[], owed = false): Entry => ({
  id: record, words, label: record.replace(/s$/, ""), op: "commercial_records", args: { record }, scope: "project", worth: "amount", filler: VALUE,
  // Only the statuses these records really have: "no paid invoices" would be untrue where paid is not a status.
  filters: [...statuses.map((s): NonNullable<Entry["filters"]>[number] => [s, [s], { status: s }]), ...(owed ? [["unpaid", ["unpaid", "outstanding", "still to be paid", "not paid"], { unpaid: true }] as NonNullable<Entry["filters"]>[number]] : [])],
  line: (r) => `${[r.code, r.party ?? r.about].filter(Boolean).join(" ") || r.date}: ${parts(r.kind === "credit note" && "credit note", amount(r.amount), String(r.status).toLowerCase())}${by(r)}${late(r)}`,
});

/** Work that got stuck between two of the five progress values. */
const gap = (id: string, args: Step["args"], what: string, words: string[]): Entry => ({
  id, words, op: "item_position", args, scope: "project", filler: ["work", "yet", "but", "is", "still", "much", "how", "worth"],
  say(ctx, r) {
    const f = facts<{ project: string; gap_value_total: number | null }>(r);
    if (!r.rows.length) return `No work on ${f.project} is ${what}.`;
    return `**${r.rows.length} ${lower(ctx, "boq_item", r.rows.length)}** on ${f.project} ${r.rows.length === 1 ? "has" : "have"} work that is ${what}${f.gap_value_total === null ? "" : `, worth **${rupees(f.gap_value_total)}**`}.\n\n${bullets(r.rows, (i) => `${i.code} ${i.item}: ${Number(i.gap_quantity).toLocaleString("en-IN")} ${i.unit}${i.gap_value === null ? "" : `, ${rupees(i.gap_value)}`}`)}`;
  },
});

const daily = (id: string, words: string[], date: (ctx: PmisContext) => string, label?: string): Entry => ({
  id, words, label, op: "daily_report", args: (ctx) => ({ date: date(ctx) }), scope: "project", filler: ["site", "work", "today"],
  say(ctx, r) {
    const f = facts<{ project: string; date: string; achieved_percent: number | null; points_gained_on_the_day: number | null; entries: number }>(r);
    const head = `${f.project} on ${f.date}: **${f.entries} ${lower(ctx, "progress_entry", f.entries)}**${f.points_gained_on_the_day === null ? "" : `, ${Math.round(f.points_gained_on_the_day * 100) / 100} points gained`}${f.achieved_percent === null ? "" : `, ${Math.round(f.achieved_percent * 10) / 10}% achieved to date`}.`;
    return `${head}${r.rows.length ? `\n\n${bullets(r.rows, (i) => `${i.item}, ${i.location}: ${i.on_the_day} ${i.unit}`)}` : ""}`;
  },
});

/** What a variation adds to the contract: its approved value once an approver has decided on it, else the value proposed. */
const variationWorth = (v: Row) => v.approved_value ?? v.value ?? null;

const status: Entry["say"] = (_, r) => (r.rows.length === 1 ? `${statusLine(r.rows[0]!)}.` : bullets(r.rows, statusLine));

export const DICTIONARY: Entry[] = [
  {
    id: "projects", words: ["projects"], label: "project", op: "portfolio_overview", scope: "every", line: statusLine,
    say: (ctx, r) => `**${r.rows.length} ${lower(ctx, "project", r.rows.length)}**.\n\n${bullets(r.rows, statusLine)}`,
  },
  { id: "progress", words: ["progress", "status", "percent complete", "percentage complete", "completion percentage"], label: "progress", op: "portfolio_overview", scope: "screen", filler: ["overall", "latest", "each", "every", "project"], say: status },
  {
    id: "finish", words: ["finish date", "end date", "completion date", "projected finish", "deadline", "behind baseline", "later than baseline", "behind their baseline"], op: "finish_dates", scope: "screen",
    filler: ["when", "expected", "days", "and", "by", "many", "how", "each", "every", "project"],
    say(ctx, r) {
      const lines = r.rows.map((p) => {
        const d = Number(p.delay_days ?? 0);
        if (!p.projected_finish) return `${p.project} has no projected finish yet: its ${lower(ctx, "schedule", 1)} has no dates.`;
        return `The projected finish of ${p.project} is **${p.projected_finish}**${p.baseline_finish ? `, ${d ? `**${Math.abs(d)} days** ${d > 0 ? "later" : "earlier"} than` : "as in"} the ${lower(ctx, "baseline", 1)} (${p.baseline_finish})` : ""}.`;
      });
      if (lines.length === 1) return lines[0]!;
      const f = facts<{ later_than_baseline: number }>(r);
      return `**${f.later_than_baseline} of ${lines.length}** ${lower(ctx, "project")} will finish later than the ${lower(ctx, "baseline", 1)}.\n\n${lines.slice(0, LIST).map((l) => `- ${l}`).join("\n")}`;
    },
  },
  {
    id: "start", words: ["start date"], op: "portfolio_overview", args: { table: false }, scope: "project", filler: ["when"],
    say: (_, r) => r.rows.map((p) => `Start of ${p.project}: **${p.start ?? "not recorded"}**.`).join("\n"),
  },
  {
    id: "customer_of", words: ["customer of", "customer for", "customer on", "client of", "client for", "client on"], op: "portfolio_overview", args: { table: false }, scope: "project", filler: ["who"],
    say: (ctx, r) => r.rows.map((p) => `The ${lower(ctx, "customer", 1)} of ${p.project} is **${p.customer ?? "not recorded"}**.`).join("\n"),
  },
  {
    id: "contract_value", words: ["contract value", "contract amount", "project value", "value of contract"], needs: ["contract_money"], op: "variations", args: { table: false }, scope: "project", filler: ["much", "how", "total", "revised"],
    say(ctx, r) {
      const f = facts<{ project: string; contract_value: Record<string, number | null> }>(r);
      const v = f.contract_value;
      return `The revised contract value of ${f.project} is **${rupees(v.revised)}**: ${rupees(v.original)} original and ${rupees(v.approved)} of approved ${lower(ctx, "variation")}. ${rupees(v.pending)} is waiting for approval and not included.`;
    },
  },
  {
    id: "activities", words: ["activities"], label: "activity", op: "schedule", scope: "project",
    filters: [["late", ["late", "delayed", "behind", "behind schedule"], { filter: "late" }], ["critical", ["critical", "on critical path"], { filter: "critical" }], ["running", ["in progress", "running", "ongoing"], { filter: "in_progress" }], ["not started", ["not started"], { filter: "not_started" }], ["finished", ["done", "finished", "completed"], { filter: "done" }]],
    line: (a) => `${a.wbs} ${a.activity}: ${parts(String(a.status).toLowerCase(), Number(a.delay_days) > 0 && `**${a.delay_days} days** late`)}${owner(a)}${a.pushed_by ? `, pushed by ${a.pushed_by}` : ""}`,
  },
  { id: "milestones", words: ["milestones"], label: "milestone", op: "milestones", scope: "project", filters: [["late", ["late", "delayed", "behind"], { late: true }]], line: (m) => `${m.milestone}: ${m.reached ? `reached ${m.reached}` : `projected ${m.projected ?? "without a date"}`}${Number(m.delay_days) > 0 ? `, **${m.delay_days} days** late` : ""}` },
  { id: "hindrances", words: ["hindrances", "blockers", "blocking work", "blocked", "blocking site"], label: "hindrance", op: "hindrances", scope: "project", filters: [["open", ["open"], {}]], line: (h) => `${h.item}, ${h.location}: ${h.action ?? "no action recorded"}${owner(h)}${by(h)}${late(h)}` },
  {
    id: "locations", words: ["locations"], label: "location", op: "location_progress", scope: "project", filters: [["behind", ["behind", "behind plan", "delayed", "late"], { behind_only: true }]],
    line: (l) => `${l.location}${l.within ? ` (${l.within})` : ""}: ${l.reported_percent}% reported${l.planned_percent === null ? "" : ` against ${l.planned_percent}% planned${Number(l.gap_points) < 0 ? `, **${Math.abs(Number(l.gap_points))} points** behind` : ""}`}`,
  },
  {
    id: "boq_items", words: ["boq items"], label: "boq_item", op: "boq_items", scope: "project", filler: ["location", "activity", "or", "any", "their", "planned", "quantity"],
    filters: [["unallocated", ["not allocated", "unallocated", "without allocation", "not assigned"], { only: "unallocated" }], ["over-quantity", ["over quantity", "exceed", "exceeding", "over their quantity", "more than their quantity"], { only: "over_quantity" }]],
    line: (i) => `${i.code} ${i.item}: ${i.quantity === null ? "no quantity" : `${Number(i.quantity).toLocaleString("en-IN")} ${i.unit ?? ""}`}${Number(i.done) ? `, ${Number(i.done).toLocaleString("en-IN")} done` : ""}${Number(i.over_by) ? ` (**${Number(i.over_by).toLocaleString("en-IN")} over**)` : ""}`,
  },
  { id: "photos", words: ["photos", "pictures", "site photos", "progress photos"], op: "photos", scope: "project", filler: ["latest", "recent", "newest", "site", "progress"], say: (_, r) => (r.rows.length ? `**${r.rows.length} photos**, the newest from ${r.rows[0]!.date}.${r.rows.length > 12 ? " The first 12 are below." : ""}` : `No progress photo is on record${facts<{ project?: string }>(r).project ? ` for ${facts<{ project: string }>(r).project}` : ""}.`) },
  daily("daily_report", ["daily report", "site report", "done today", "work done today", "done on site today", "happened today", "happened on site today"], (ctx) => ctx.today, "daily_report"),
  daily("daily_report_yesterday", ["daily report yesterday", "yesterday daily report", "done yesterday", "work done yesterday", "done on site yesterday", "happened yesterday", "happened on site yesterday"], yesterday),
  { id: "updates", words: ["progress updates", "progress entries", "site updates"], label: "progress_entry", op: "progress_updates", scope: "project", filler: ["latest", "recent"], filters: [["today's", ["today"], (ctx) => ({ from: ctx.today })], ["yesterday's", ["yesterday"], (ctx) => ({ from: yesterday(ctx), to: yesterday(ctx) })]], line: (e) => `${e.date}: ${e.item}, ${e.location}, ${e.quantity} ${e.unit}${e.by ? `, by ${e.by}` : ""}` },
  {
    id: "targets", words: ["targets missed", "missed targets", "missed target", "behind target", "items behind target", "period review"], label: "period_review", op: "period_review", scope: "project", filler: ["items", "latest"],
    say(ctx, r) {
      const f = facts<{ project: string; period: string; behind: number; behind_by_reason: Record<string, number> }>(r);
      if (!r.rows.length) return `Nothing on ${f.project} was behind ${lower(ctx, "target", 1)} in ${f.period}.`;
      return `**${f.behind} items** on ${f.project} are behind ${lower(ctx, "target", 1)} in ${f.period}.\n\n${bullets(r.rows, (i) => `${i.item}, ${i.location}: ${i.achieved} of ${i.target} ${i.unit}${i.reason ? `, ${String(i.reason).toLowerCase()}` : ", no reason recorded"}`)}`;
    },
  },
  gap("not_measured", { gap: "not_measured" }, "reported but not measured", ["reported not measured", "unmeasured", "not measured"]),
  gap("not_billed", { gap: "not_claimed" }, "measured but not billed", ["measured not billed", "measured not claimed", "unbilled", "not billed", "ready to bill", "measured and not billed"]),
  gap("not_certified", { gap: "not_certified" }, "billed but not certified", ["billed not certified", "claimed not certified", "not certified", "uncertified"]),
  { id: "tasks", words: ["tasks", "to dos", "todos", "action items"], label: "task", op: "tasks", scope: "every", filters: [["overdue", ["overdue", "late", "pending overdue"], { overdue: true }], ["own", ["my", "assigned to me"], { mine: true }], ["open", ["open", "pending"], { status: "open" }], ["finished", ["done", "completed", "finished", "closed"], { status: "done" }]], line: (t) => `${t.task}${owner(t)}${by(t)}${late(t)}` },
  { id: "snags", words: ["snags", "defects", "punch list"], label: "snag", op: "snags", scope: "project", filters: [["open", ["open", "still open", "pending"], { status: "open" }], ["resolved", ["resolved", "fixed"], { status: "resolved" }], ["closed", ["closed"], { status: "closed" }], ["overdue", ["overdue", "late"], { overdue: true }]], line: (s) => `${s.code} ${s.snag}, ${s.location}${by(s)}${late(s)}` },
  {
    id: "statutory", words: ["statutory approvals", "government approvals", "nocs", "no objection certificates", "permits", "clearances"], label: "statutory_approval", op: "statutory_approvals", scope: "project",
    // "not submitted" before "submitted", which its words contain.
    filters: [["not submitted", ["not submitted", "not applied"], { status: "not_submitted" }], ["in review", ["in review", "under review"], { status: "in_review" }], ["submitted", ["submitted"], { status: "submitted" }], ["waiting", ["waiting for approval", "waiting", "pending"], { waiting: true }], ["approved", ["approved", "granted", "received"], { status: "approved" }], ["rejected", ["rejected", "refused"], { status: "rejected" }], ["overdue", ["overdue", "late", "past due"], { overdue: true }]],
    line: (s) => `${s.approval}, ${s.authority}: ${String(s.status).toLowerCase()}${by(s)}${late(s)}${Number(s.documents_waiting) > 0 ? `, ${s.documents_waiting} waiting for verification` : ""}`,
  },
  {
    id: "approvals", words: ["approvals", "approval requests"], label: "approval", op: "approvals", scope: "every",
    filters: [["", ["waiting for me", "my", "for me"], { waiting_for_me: true }], ["pending", ["pending", "open", "waiting"], { status: "pending" }], ["approved", ["approved"], { status: "approved" }], ["rejected", ["rejected"], { status: "rejected" }]],
    line: (a) => `${a.request}, from ${a.submitted_by} on ${a.submitted}${a.at_step ? `, waiting at ${a.at_step}` : ""}`,
  },
  {
    id: "my_approvals", words: ["waiting for my approval", "need to approve", "have to approve", "pending with me", "waiting for me"], op: "approvals", args: { waiting_for_me: true }, scope: "every",
    say: (ctx, r) => (r.rows.length ? `**${r.rows.length} ${lower(ctx, "approval", r.rows.length)}** waiting for you.\n\n${bullets(r.rows, (a) => `${a.request}, from ${a.submitted_by} on ${a.submitted}`)}` : `Nothing is waiting for your ${lower(ctx, "approval", 1)}.`),
  },
  { id: "observations", words: ["observations", "ai observations", "camera observations"], label: "observation", op: "ai_observations", scope: "project", filters: [["open", ["open", "pending", "to review", "waiting for review", "wait for review"], { status: "open" }], ["accepted", ["accepted"], { status: "accepted" }], ["rejected", ["rejected"], { status: "rejected" }], ["reviewed", ["reviewed"], { status: "reviewed" }]], line: (o) => `${o.item}, ${o.location}: AI ${o.ai_percent}%, reported ${o.reported_percent ?? "nothing"}${o.reported_percent === null ? "" : "%"}` },
  {
    id: "variations", words: ["variations", "change orders"], label: "variation", op: "variations", scope: "project", worth: variationWorth, filler: VALUE,
    filters: [["pending", ["pending", "submitted"], { status: "submitted" }], ["approved", ["approved"], { status: "approved" }], ["rejected", ["rejected"], { status: "rejected" }], ["draft", ["draft"], { status: "draft" }]],
    line: (v) => `${v.code} ${v.title}: ${parts(v.approved_value === null || v.approved_value === undefined ? amount(v.value) : `${rupees(v.approved_value)} approved${v.approved_value === v.value ? "" : ` of ${rupees(v.value)} proposed`}`, String(v.status).toLowerCase())}`,
  },
  { id: "bills", words: ["bills", "running bills", "ra bills"], label: "running_bill", op: "bills", scope: "project", filters: [["unpaid", ["unpaid", "outstanding", "not paid"], { unpaid: true }]], line: (b) => `No. ${b.bill}: ${parts(amount(b.this_bill_claimed, " claimed"), amount(b.this_bill_certified, " certified"), `status ${String(b.status).toLowerCase()}`)}${b.overdue === "yes" ? " (**overdue**)" : ""}` },
  {
    id: "outstanding", words: ["outstanding", "outstanding amount", "owed to us", "customer owes", "client owes"], needs: ["contract_money"], op: "bills", args: { unpaid: true }, scope: "project", filler: ["much", "how", "money", "total", "still"],
    say: (ctx, r) => `**${rupees(facts<{ outstanding_total: number | null }>(r).outstanding_total)}** is outstanding from the ${lower(ctx, "customer", 1)} on ${facts<{ project: string }>(r).project}, on ${r.rows.length} ${lower(ctx, "running_bill", r.rows.length)}.`,
  },
  {
    id: "cash", words: ["cash flow", "cash position", "net cash", "received", "paid", "received and paid", "spent"], label: "cash_flow", needs: ["contract_money", "cost"], op: "cash_flow", scope: "project", filler: ["much", "how", "money", "so", "far", "been", "date", "till", "cash"],
    say(_, r) {
      const f = facts<{ project: string; to_date: { received: number | null; paid: number | null; net: number | null } | null }>(r);
      return f.to_date ? `${f.project} to date: **${rupees(f.to_date.received)}** received, **${rupees(f.to_date.paid)}** paid out, net ${rupees(f.to_date.net)}.` : `No cash movement is recorded on ${f.project} yet.`;
    },
  },
  {
    id: "overrun", words: ["over budget", "cost overrun", "budget overrun", "cost against budget", "cost running over budget", "running over budget", "overrun"], needs: ["cost"], op: "portfolio_overview", args: { table: false }, scope: "every", filler: ["where", "cost", "projects"],
    say(ctx, r) {
      const f = facts<{ cost_against_budget: string | { project: string; cost_to_date: number | null; budget_of_work_done: number | null; overrun: number | null; overrun_percent: number | null }[] }>(r).cost_against_budget;
      if (f === COST_WIDGET_HIDDEN) return "Cost against budget is read from the Cost overrun risk widget of the home screen, which your company has hidden. An admin can show it again in Company settings, Home screens.";
      if (typeof f === "string") return "Your role does not show cost and budget.";
      const over = f.filter((x) => Number(x.overrun) > 0);
      if (!over.length) return `No ${lower(ctx, "project", 1)} has a cost above the budget of the work done, as far as costs are recorded.`;
      return `Cost is above the budget of the work done on **${over.length} ${lower(ctx, "project", over.length)}**.\n\n${over.map((x) => `- ${x.project}: **${rupees(x.overrun)}** over${x.overrun_percent === null ? "" : ` (${Math.round(x.overrun_percent * 10) / 10}%)`}, ${rupees(x.cost_to_date)} spent against ${rupees(x.budget_of_work_done)} budgeted`).join("\n")}`;
    },
  },
  {
    id: "data_gaps", words: ["data gaps", "missing data", "data missing", "information missing", "setup missing", "missing information"], op: "data_gaps", scope: "project",
    say: (_, r) => (r.rows.length ? `**${r.rows.length} data gaps** on ${facts<{ project: string }>(r).project}.\n\n${bullets(r.rows, (g) => `${g.gap}${g.blocks ? ` (**blocks** ${g.blocks})` : ""}`)}` : `No data gap you can see is open on ${facts<{ project: string }>(r).project}.`),
  },
  { id: "design", words: ["design files", "drawings", "designs"], label: "design_file", op: "design_files", scope: "project", line: (d) => `${d.code ? `${d.code} ` : ""}${d.file}: ${String(d.status).toLowerCase()}${d.version ? `, version ${d.version}` : ""}` },
  commercial("purchase_requests", ["purchase requests", "material requests"], PURCHASE_REQUEST_STATUSES),
  commercial("vendor_orders", ["vendor orders", "purchase orders", "work orders"], VENDOR_ORDER_STATUSES, true),
  commercial("vendor_invoices", ["vendor invoices", "supplier invoices"], VENDOR_INVOICE_STATUSES, true),
  commercial("vendor_payments", ["vendor payments"], PAYMENT_STATUSES),
  commercial("expenses", ["expenses"], PAYMENT_STATUSES),
  commercial("client_orders", ["client orders"], CLIENT_ORDER_STATUSES),
  commercial("client_invoices", ["client invoices", "customer invoices"], CLIENT_INVOICE_STATUSES, true),
  commercial("client_payments", ["client payments", "customer payments"], []),
  ...(["customer", "vendor", "subcontractor", "consultant"] as const).map((kind): Entry => ({ id: `${kind}s`, words: [`${kind}s`, ...(kind === "customer" ? ["clients"] : kind === "vendor" ? ["suppliers"] : [])], label: kind, op: "parties", args: { kind }, scope: "none", filler: ["who"], line: (p) => `${p.name}${p.state ? `, ${p.state}` : ""}` })),
  {
    id: "people", words: ["people", "team", "team members", "members", "works", "working", "has access", "have access", "staff"], label: "user", op: "people", filler: ["who", "works", "working", "company", "their", "roles", "and", "with"],
    // The people of the whole company are for whoever manages users; anyone else asks about a project.
    scope: (ctx) => (can(ctx.caller.access, "users", "view") ? "every" : "project"), line: (p) => `${p.name}, ${inSentence(String(p.role))}${p.active === "no" ? " (inactive)" : ""}`,
  },
  ...SYSTEM_ROLE_KEYS.map((role): Entry => ({ id: `people_${role}`, words: [role], label: role, op: "people", args: { role }, filler: ["who"], scope: (ctx) => (can(ctx.caller.access, "users", "view") ? "every" : "project"), line: (p) => `${p.name}${p.projects ? `: ${p.projects}` : ""}` })),
  {
    id: "access", words: ["access", "permissions", "rights", "my role", "can do", "allowed to do", "allowed to see", "can see", "can access"], op: "access", scope: "none", filler: ["my", "role", "am", "i", "have", "system", "and", "user"],
    filters: SYSTEM_ROLE_KEYS.map((role) => ["", [role], { role }]),
    say(_, r) {
      const f = facts<{ role: string; every_project: string; amounts_seen: string }>(r);
      const may = r.rows.filter((m) => m.actions !== "none");
      return `**${f.role}** has access to ${may.length} of ${r.rows.length} parts of the system. Projects: ${f.every_project === "yes" ? "every one" : f.every_project}. Amounts seen: ${inSentence(f.amounts_seen)}.\n\nThe table lists what the role may do on each part.`;
    },
  },
  { id: "roles", words: ["roles", "roles and permissions", "roles and access", "user roles"], label: "role", op: "access", args: { all: true }, scope: "none", filler: ["different", "company", "system"], line: (x) => `**${x.role}**: ${x.people} ${x.people === 1 ? "person" : "people"}, sees ${x.every_project === "yes" ? "every project" : "the projects they are added to"}, amounts: ${inSentence(String(x.amounts_seen))}` },
  { id: "approval_steps", words: ["approval steps", "approval workflow", "approval rules", "approval process", "approval matrix"], op: "approval_steps", scope: "none", say: (_, r) => approvers(r) },
];

export const approvers = (r: OpResult) => (r.rows.length ? bullets(r.rows, (s) => `${s.record}, ${s.step}: **${s.approver}**${s.from_amount ? `, from ${rupees(s.from_amount)}` : ""}`) : "No approval steps are set up for that.");

const COUNT = ["how many", "number of", "total number of", "count of", "count"];
const FILLER = "a about all an any are at available can current currently details did display do does each existing exist find for from get give got had has have in is let list many me now of on our please project right see shall show summary tell that the there this to total us view was we were what which you";

/** Words that stand anywhere without changing what is asked. Never add "not", "no", "why" or "who" here. */
const EMPTY = new Set(["a", "an", "the", "is", "are", "was", "were", "but", "yet", "still"]);
/** Words without the empty ones and without their plural s, so "snags" and "snag" are one. Used on both sides, so what it does to other words does not matter. */
export const stem = (text: string) => ` ${text.toLowerCase().replace(/[^a-z0-9@]+/g, " ").trim().split(" ").filter((w) => !EMPTY.has(w)).map((w) => (w.length > 3 ? w.replace(/ies$/, "y").replace(/([^s])s$/, "$1") : w)).join(" ")} `;
const FILLER_WORDS = new Set(stem(FILLER).trim().split(" "));
const longest = (phrases: string[]) => phrases.map(stem).sort((a, b) => b.length - a.length);
/** The text without the first of these phrases found in it; null when none is. */
function without(text: string, phrases: string[]): string | null {
  const found = longest(phrases).find((p) => text.includes(p));
  return found === undefined ? null : text.replace(found, "  ").replace(/ +/g, " ");
}

interface Match {
  entry: Entry;
  args: Step["args"];
  shown: string[];
  counted: boolean;
}

function read(ctx: PmisContext, entry: Entry, text: string): Match | null {
  const count = without(text, COUNT);
  let rest = count ?? text;
  // The subject goes first: its words may contain those of a filter ("not certified", "waiting for me").
  const subject = without(rest, [...entry.words, ...(entry.label ? [ctx.label(entry.label), ctx.label(entry.label, "many")] : [])]);
  if (subject === null) return null;
  rest = subject;
  const args: Step["args"] = { ...(typeof entry.args === "function" ? entry.args(ctx) : entry.args) };
  const shown: string[] = [];
  for (const [name, words, adds] of entry.filters ?? []) {
    const role = SYSTEM_ROLE_KEYS.find((k) => k === words[0]);
    const next = without(rest, role ? [role, ctx.label(role), ctx.label(role, "many")] : words);
    if (next === null) continue;
    for (const [k, v] of Object.entries(typeof adds === "function" ? adds(ctx) : adds)) {
      // Two filters that exclude each other: left to the model.
      if (args[k] !== undefined && args[k] !== v) return null;
      args[k] = v;
    }
    if (name) shown.push(name);
    rest = next;
  }
  const filler = new Set((entry.filler ?? []).map((w) => stem(w).trim()));
  const understood = rest.trim().split(" ").every((w) => !w || w === "@p" || FILLER_WORDS.has(w) || filler.has(w));
  return understood ? { entry, args, shown, counted: count !== null } : null;
}

/** The question by the dictionary. `text` has @p where a project was named, and `ctx.project` is that one or the one on screen. */
export function lookUp(ctx: PmisContext, text: string): Known<PmisContext> | null {
  const stemmed = stem(text);
  const size = (e: Entry) => Math.max(0, ...longest([...e.words, ...(e.label ? [ctx.label(e.label), ctx.label(e.label, "many")] : [])]).filter((w) => stemmed.includes(w)).map((w) => w.length));
  // The longest name of a subject wins: "vendor invoices" are not "vendors".
  const found = DICTIONARY.map((e) => ({ e, n: size(e) })).filter((x) => x.n > 0).sort((a, b) => b.n - a.n).map(({ e }) => read(ctx, e, stemmed)).find((m) => m !== null);
  if (!found) return null;
  const { entry, shown, counted } = found;
  if (entry.needs && !entry.needs.some((t) => sees(ctx.caller.access, t))) {
    return { id: entry.id, ctx, steps: [], say: () => `Your role does not show ${entry.needs!.map((t) => inSentence(ctx.label(t))).join(" or ")}. An admin can change what your role sees.` };
  }
  const scope = typeof entry.scope === "function" ? entry.scope(ctx) : entry.scope;
  const pointed = text.includes("@p") || / (this|the) project /.test(` ${text} `);
  if (scope === "none" && text.includes("@p")) return null;
  const several = !pointed && / (projects|(each|every) project) /.test(` ${text} `);
  // Its answer is worded for one project: several are for the model.
  const all = scope === "project" && several;
  if (all && entry.say) return null;
  const project = scope === "none" || several || (scope === "every" && !pointed) ? null : ctx.project;
  const base = { id: entry.id, ctx, steps: [{ op: entry.op, args: { table: true, ...found.args, ...(project ? { project: project.id } : all ? { project: "all" } : {}) } }] };
  if (scope === "project" && !project && !all) {
    if (!ctx.projects.length) return null;
    const named = (p: { name: string; code: string }) => (ctx.projects.filter((o) => o.name === p.name).length > 1 ? p.code : p.name);
    return { ...base, ask: { question: `Which ${lower(ctx, "project", 1)}?`, options: [...ctx.projects.slice(0, 7).map(named), ...(entry.say ? [] : [`All ${lower(ctx, "project")}`])] } };
  }
  return {
    ...base,
    say([r]) {
      if (entry.say && !(entry.id === "projects" && counted)) return entry.say(ctx, r!);
      const n = r!.rows.length;
      const kind = shown.map((s) => `${s} `).join("");
      const where = project ? ` on ${project.name}` : all ? ` across all ${lower(ctx, "project")}` : "";
      const { worth: of } = entry;
      const amounts = of ? r!.rows.map((x) => (typeof of === "function" ? of(x) : x[of])) : [];
      const worth = n > 1 && entry.worth && amounts.every((v) => typeof v === "number") ? `, worth **${rupees(decimal.sum(amounts.map((v) => (v as number).toFixed(2))))}** in total` : "";
      if (!n) return `No ${kind}${lower(ctx, entry.label!, 1)}${where}.`;
      return `**${n} ${kind}${lower(ctx, entry.label!, n)}**${where}${worth}.${counted ? "" : `\n\n${bullets(r!.rows, (x) => `${all ? `${x.project}, ` : ""}${entry.line!(x)}`)}`}`;
    },
  };
}
