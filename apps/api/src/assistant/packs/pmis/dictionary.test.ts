import { resolveLabel, SYSTEM_ROLES } from "@pmis/shared";
import { describe, expect, it } from "vitest";
import { knownQuestion } from "./intents";
import type { PmisContext } from "./operations";

const projects = [{ id: "w", code: "WFR-01", name: "Whitefield Residences" }, { id: "s", code: "SH17-W", name: "SH-17 Widening" }];
const as = (role: keyof typeof SYSTEM_ROLES, screen?: string, labels = {}): PmisContext => ({
  caller: { access: { role: { key: role, name: null, system: true }, ...SYSTEM_ROLES[role] } } as never, reader: {} as never, today: "2026-12-25", projects,
  project: projects.find((p) => p.id === screen) ?? null, label: (key, form) => resolveLabel(key, { tenant: labels }, form),
});
/** The one operation a question is turned into, without the table flag. */
function plan(question: string, ctx = as("admin", "w")) {
  const known = knownQuestion(ctx, question);
  if (!known) return null;
  if (known.ask) return "asks";
  const [step] = known.steps;
  const { table: _, ...args } = step?.args ?? {};
  return step ? [step.op, args] : known.id;
}

describe("the dictionary", () => {
  it("understands a subject, its filters and a project in any wording", () => {
    const w = { project: "w" };
    for (const [question, op, args] of [
      ["Which activities are late?", "schedule", { filter: "late", ...w }],
      ["how many delayed activities are there on SH17-W", "schedule", { filter: "late", project: "s" }],
      ["Show me all the open snags", "snags", { status: "open", ...w }],
      ["How many snags are overdue in Whitefield Residences?", "snags", { overdue: true, ...w }],
      ["list overdue tasks", "tasks", { overdue: true }],
      ["what are my open tasks", "tasks", { mine: true, status: "open" }],
      ["What is waiting for my approval?", "approvals", { waiting_for_me: true }],
      ["how many approvals are pending", "approvals", { status: "pending" }],
      ["What work is measured but not billed yet?", "item_position", { gap: "not_claimed", ...w }],
      ["Where is cost running over budget?", "portfolio_overview", {}],
      ["How much money have we received so far?", "cash_flow", w],
      ["When will the project finish?", "finish_dates", w],
      ["when will SH17-W be completed", "finish_dates", { project: "s" }],
      ["Which projects are behind baseline, and by how many days?", "finish_dates", {}],
      ["Show open snags in all projects", "snags", { status: "open", project: "all" }],
      ["Which NOCs are overdue?", "statutory_approvals", { overdue: true, ...w }],
      ["show the statutory approvals", "statutory_approvals", w],
      ["Which statutory approvals are waiting for approval?", "statutory_approvals", { waiting: true, ...w }],
      ["how many government approvals are not submitted", "statutory_approvals", { status: "not_submitted", ...w }],
      ["show approved NOCs on SH17-W", "statutory_approvals", { status: "approved", project: "s" }],
      ["show submitted NOCs", "statutory_approvals", { status: "submitted", ...w }],
      ["Show overdue statutory approvals in all projects", "statutory_approvals", { overdue: true, project: "all" }],
      ["which variations are pending and what is their value", "variations", { status: "submitted", ...w }],
      ["show rejected observations", "ai_observations", { status: "rejected", ...w }],
      ["show the latest site photos", "photos", w],
      ["Which BOQ items are unallocated?", "boq_items", { only: "unallocated", ...w }],
      ["What was done on site yesterday?", "daily_report", { date: "2026-12-24", ...w }],
      ["what is the progress", "portfolio_overview", w],
      ["What is the progress of all projects?", "portfolio_overview", {}],
      ["how many projects do we have", "portfolio_overview", {}],
      ["show approved variations", "variations", { status: "approved", ...w }],
      ["show unpaid vendor invoices", "commercial_records", { record: "vendor_invoices", unpaid: true, ...w }],
      ["list our vendors", "parties", { kind: "vendor" }],
      ["What data is missing?", "data_gaps", w],
      ["Who is working on SH17-W?", "people", { project: "s" }],
      ["who are the site engineers", "people", { role: "site_engineer" }],
    ] as const) expect(plan(question), question).toEqual([op, args]);
  });

  it("understands questions about roles and access", () => {
    for (const [question, op, args] of [
      ["What is my role?", "access", {}],
      ["What access do I have?", "access", {}],
      ["What can I do?", "access", {}],
      ["what can a site engineer do", "access", { role: "site_engineer" }],
      ["show all roles", "access", { all: true }],
      ["Can a site engineer approve bills?", "access", { module: "bills", role: "site engineer" }],
      ["can I delete snags", "access", { module: "snags" }],
      ["Is the project manager allowed to edit the schedule?", "access", { module: "schedule", role: "project manager" }],
      ["Who can delete snags?", "access", { module: "snags", all: true }],
      ["Who approves variations?", "approval_steps", { module: "variations" }],
    ] as const) expect(plan(question), question).toEqual([op, args]);
  });

  it("leaves to the model whatever it does not understand to the last word", () => {
    for (const q of [
      "Why are snags still open?", "Why is the fire NOC still not approved?", "Show approved and rejected NOCs", "Which snags are not closed?", "Show open snags of Ravi", "Which activities are late because of rain?", "Is the project done?", "Show completed projects", "Who raised the open snags?",
      "show open and closed snags", "How many snags were closed last month?", "Show paid vendor invoices", "What is the finish date without rain?", "Which photos show cracks?", "Compare WFR-01 and SH17-W", "Are there tasks without an owner?", "can we fly", "What is the weather?",
    ]) expect(plan(q), q).toBeNull();
    expect(plan("Are there open snags?")).toEqual(["snags", { status: "open", project: "w" }]);
  });

  it("asks which project, with options that answer themselves", () => {
    const known = knownQuestion(as("admin"), "Show open snags?")!;
    expect(known.ask).toEqual({ question: "Which project?", options: ["Whitefield Residences", "SH-17 Widening", "All projects"] });
    expect(plan(`Show open snags?\nWhich project? ${known.ask!.options[1]}`, as("admin"))).toEqual(["snags", { status: "open", project: "s" }]);
    expect(plan("Show open snags?\nWhich project? All projects", as("admin"))).toEqual(["snags", { status: "open", project: "all" }]);
    // An answer worded for one project cannot be given for all.
    expect(knownQuestion(as("admin"), "What is the contract value?")!.ask!.options).toEqual(["Whitefield Residences", "SH-17 Widening"]);
    expect(plan("When will the project finish on WFR-01", as("admin"))).toEqual(["finish_dates", { project: "w" }]);
    // The company's people are for whoever manages users.
    expect([plan("who are the site engineers", as("admin")), plan("who are the site engineers", as("site_engineer"))]).toEqual([["people", { role: "site_engineer" }], "asks"]);
  });

  it("lists and totals approved variations at the value the approver set, not the one proposed", () => {
    const known = knownQuestion(as("admin", "w"), "show approved variations")!;
    const rows = [
      // The approver lowered the quantity: 5 lakh proposed, 4 lakh approved.
      { code: "V-1", title: "Extra slab", value: 500_000, approved_value: 400_000, status: "Approved" },
      { code: "V-2", title: "Railing", value: 100_000, approved_value: 100_000, status: "Approved" },
    ];
    const text = known.say!([{ title: "Variations", rows, columns: {}, canExport: true }]);
    expect(text).toContain("V-1 Extra slab: ₹4.00 L approved of ₹5.00 L proposed");
    expect(text).toContain("V-2 Railing: ₹1.00 L approved,");
    expect(text).toContain("worth **₹5.00 L** in total");
  });

  it("understands the suggested questions in the company's own words for project and approval", () => {
    const ctx = as("admin", "w", { project: { one: "Site", many: "Sites" }, approval: { one: "Sign-off", many: "Sign-offs" } });
    expect(plan("How are my sites doing?", ctx)).toEqual(["portfolio_overview", {}]);
    expect(plan("What is waiting for my sign-off?", ctx)).toEqual(["approvals", { waiting_for_me: true }]);
    expect(plan("When will the site finish?", ctx)).toEqual(["finish_dates", { project: "w" }]);
  });
  it("understands why the project is behind its baseline, in the company's word for it", () => {
    // Its reads are left to what the role may do, so the reader is asked.
    const may = (ctx: PmisContext): PmisContext => ({ ...ctx, reader: { allowed: () => true } as never });
    expect(plan("Why are we behind the baseline?", may(as("admin", "w")))).toEqual(["portfolio_overview", { project: "w" }]);
    expect(plan("Why are we behind the master plan?", may(as("admin", "w", { baseline: { one: "Master plan", many: "Master plans" } })))).toEqual(["portfolio_overview", { project: "w" }]);
  });

  it("knows the company's own words", () => {
    const ctx = as("admin", "w", { snag: { one: "Punch item", many: "Punch items" } });
    expect(plan("Show open punch items", ctx)).toEqual(["snags", { status: "open", project: "w" }]);
  });
});
