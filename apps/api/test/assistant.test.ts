import type { INestApplication } from "@nestjs/common";
import { ASSISTANT_MODELS, type AssistantRecord, type AssistantReply } from "@pmis/shared";
import { Client, type Pool } from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { AssistantRetention } from "../src/assistant/assistant-retention";
import { EndpointReader } from "../src/assistant/endpoint-reader";
import { Llm, type LlmRequest } from "../src/assistant/llm/llm";
import { DICTIONARY } from "../src/assistant/packs/pmis/dictionary";
import { operations } from "../src/assistant/packs/pmis/operations";
import { PG_POOL } from "../src/common/db.module";
import { type RequestContext, systemAccess } from "../src/common/request-context";
import { ScheduleController } from "../src/schedule/schedule.controller";
import { createTestApp, loginAs } from "./helpers";

type Agent = Awaited<ReturnType<typeof loginAs>>;
interface Outcome {
  op: string;
  ok: boolean;
  error?: string;
  total_rows: number;
  rows: Record<string, unknown>[];
  facts: Record<string, unknown>;
}

/** A model that gives the replies queued for it and keeps what it was sent. */
class FakeLlm extends Llm {
  configured = true;
  replies: object[] = [];
  asked: LlmRequest[] = [];
  tokens = 100;
  async generate(r: LlmRequest) {
    this.asked.push({ ...r, turns: [...r.turns] });
    r.calls.push({ model: "fake", status: 200, promptTokens: this.tokens, outputTokens: 0, thinkingTokens: 0, ms: 1 });
    const text = JSON.stringify(this.replies.shift() ?? { action: "answer", message: "Done.", questions: [] });
    r.onChunk(text);
    return text;
  }
}

/** The arguments each operation is tried with on the demo building project. */
const TRY: Record<string, object[]> = {
  portfolio_overview: [{}, { project: "WFR-01" }],
  finish_dates: [{}, { project: "WFR-01" }],
  photos: [{}, { project: "all" }],
  boq_items: [{}, { only: "unallocated" }, { only: "over_quantity" }, { project: "all" }],
  boq_revisions: [{}],
  monthly_progress: [{}, { project: "WFR-01", month: "2026-01" }],
  schedule: [{ filter: "late" }, { from: "2026-12-21", to: "2026-12-27" }, { project: "all" }, { filter: "critical" }, {}],
  milestones: [{}],
  hindrances: [{}],
  location_progress: [{ behind_only: true }, { no_update_since: "2026-12-18" }],
  progress_updates: [{ from: "2020-01-01" }],
  item_position: [{ gap: "not_measured" }, { gap: "not_certified", by_location: true }],
  daily_report: [{}],
  period_review: [{}, { show: "all" }],
  data_gaps: [{}],
  tasks: [{ overdue: true }, { mine: true }],
  snags: [{ overdue: true }],
  statutory_approvals: [{}, { overdue: true }, { waiting: true }, { status: "approved" }, { project: "all" }],
  approvals: [{ waiting_for_me: true }, { project: "WFR-01", status: "approved" }],
  ai_observations: [{}, { status: "rejected" }, { status: "all" }],
  variations: [{}],
  bills: [{}],
  cash_flow: [{}, { granularity: "year" }],
  commercial_records: ["purchase_requests", "vendor_orders", "vendor_invoices", "vendor_payments", "expenses", "client_orders", "client_invoices", "client_payments"].map((record) => ({ record })),
  design_files: [{}],
  access: [{}, { role: "site_engineer" }, { module: "bills" }, { all: true }],
  people: [{}, { project: "WFR-01" }, { role: "site_engineer" }],
  approval_steps: [{}, { module: "variations" }],
  parties: [{ kind: "customer" }, {}],
};

let app: INestApplication;
let db: Client;
let admin: Agent;
let planner: Agent;
let other: Agent;
let projects: Record<string, string>;
const llm = new FakeLlm();

async function ask(agent: Agent, message: string, body: object = {}) {
  const res = await agent.post("/api/v1/assistant/ask").send({ message, ...body }).expect(200);
  const events = res.text.split("\n\n").filter((e) => e.startsWith("event:")).map((e) => {
    const [name, data] = e.split("\n");
    return { name: name!.slice(7), data: JSON.parse(data!.slice(6)) as unknown };
  });
  const last = events.at(-1)!;
  return { events, reply: last.name === "done" ? (last.data as AssistantReply) : null, error: last.name === "error" ? (last.data as { message: string }).message : null };
}

/** Has the model ask for these reads and gives back what it was shown. */
async function readAs(agent: Agent, steps: { op: string; args: object }[], body: object = {}) {
  llm.asked = [];
  llm.replies = [{ action: "query", message: "", questions: [], plan_json: JSON.stringify({ steps }) }];
  await ask(agent, "please look into something for me", body);
  const shown = llm.asked[1]!.turns.at(-1)!.text;
  return { shown, outcomes: shown.startsWith("RESULTS") ? (JSON.parse(shown.slice(shown.indexOf("\n") + 1)) as Outcome[]) : [] };
}

/** Gives or takes the assistant from the planner's role, which sees no money and may not export everything. */
const plannerMay = (actions: string[]) =>
  db.query(`update roles set permissions = permissions || $1::jsonb where key = 'planning_engineer'`, [JSON.stringify({ assistant: actions })]);

beforeAll(async () => {
  app = await createTestApp({ llm });
  db = new Client({ connectionString: process.env.DATABASE_URL });
  await db.connect();
  await plannerMay(["view"]);
  [admin, planner, other] = await Promise.all([loginAs(app, "admin@navkar.demo"), loginAs(app, "planner@navkar.demo"), loginAs(app, "owner@otherco.demo")]);
  const list = (await admin.get("/api/v1/projects").expect(200)).body as { id: string; code: string }[];
  projects = Object.fromEntries(list.map((p) => [p.code, p.id]));
});
beforeEach(() => {
  llm.asked = [];
  llm.replies = [];
  llm.tokens = 100;
  llm.configured = true;
});
afterAll(async () => {
  await plannerMay([]);
  await db.end();
  await app.close();
});

describe("who may ask", () => {
  it("is every system role, and a custom role once an admin gives it", async () => {
    for (const email of ["admin@navkar.demo", "pm@navkar.demo", "site@navkar.demo"]) expect((await ask(await loginAs(app, email), "hello")).reply).toMatchObject({ action: "answer" });
    await plannerMay([]);
    await planner.post("/api/v1/assistant/ask").send({ message: "hello" }).expect(403);
    await planner.get("/api/v1/assistant/questions").expect(403);
    await plannerMay(["view"]);
  });
  it("sees the models to choose from, and none before a model is set up", async () => {
    const models = async () => (await admin.get("/api/v1/assistant/models").expect(200)).body.models;
    expect(await models()).toEqual(ASSISTANT_MODELS);
    llm.configured = false;
    expect(await models()).toBeNull();
    await admin.post("/api/v1/assistant/ask").send({ message: "hello", model: "some-other-model" }).expect(400);
  });
  it("is told what is wrong with the request before anything is streamed", async () => {
    await admin.post("/api/v1/assistant/ask").send({ message: "" }).expect(400);
  });
});

describe("every operation", () => {
  it("works on the demo data and sends nothing but reads to the database", async () => {
    expect(Object.keys(TRY).sort()).toEqual(Object.keys(operations).sort());
    const statements: string[] = [];
    const pool = app.get<Pool>(PG_POOL);
    const query = pool.query;
    pool.query = function (this: Pool, ...a: unknown[]) {
      statements.push(typeof a[0] === "string" ? a[0] : (a[0] as { text: string }).text);
      return (query as (...x: unknown[]) => unknown).apply(this, a);
    } as Pool["query"];
    const connect = pool.connect;
    let transactions = 0;
    // pool.query takes its client through the callback form; a promise is a transaction.
    pool.connect = function (this: Pool, ...a: unknown[]) {
      if (!a.length) transactions++;
      return (connect as (...x: unknown[]) => unknown).apply(this, a);
    } as Pool["connect"];
    try {
      for (const [op, tries] of Object.entries(TRY)) {
        for (const args of tries) {
          const { outcomes, shown } = await readAs(admin, [{ op, args }], { projectId: projects["WFR-01"] });
          expect(outcomes[0], `${op} ${JSON.stringify(args)}: ${shown.slice(0, 300)}`).toMatchObject({ op, ok: true });
          // What the model is told it can filter by is what the rows have.
          for (const row of outcomes[0]!.rows.slice(0, 1)) expect(operations[op]!.columns, op).toEqual(expect.arrayContaining(Object.keys(row)));
        }
      }
    } finally {
      pool.query = query;
      pool.connect = connect;
    }
    expect(statements.length).toBeGreaterThan(50);
    // It keeps the person's conversation (ADR 0045), and writes nothing else. The app's job worker shares the pool and
    // may send emails other test files queued meanwhile: that statement is the mailer's, never the assistant's.
    const own = /"assistant_(conversations|questions|token_use)"|^update notifications set email_status = 'sent'/;
    expect(statements.filter((s) => !own.test(s) && (!/^\s*(--.*\n\s*)*(select|with)\b/i.test(s) || /\b(insert into|update \w+ set|delete from|truncate|alter|drop|create)\b/i.test(s) || /\bfor (update|share)\b/i.test(s)))).toEqual([]);
    expect(transactions).toBe(0);
  });

  it("can only call GET endpoints, with the rights of the caller", () => {
    const reader = app.get(EndpointReader);
    const as = (role: string) => ({ access: systemAccess(role) }) as RequestContext;
    expect(reader.allowed(as("admin"), ScheduleController, "list")).toBe(true);
    expect(reader.allowed(as("admin"), ScheduleController, "freeze")).toBe(false);
    expect(reader.allowed(as("admin"), ScheduleController, "setLinks")).toBe(false);
    expect(reader.allowed({ access: { ...systemAccess("admin"), permissions: {} } } as RequestContext, ScheduleController, "list")).toBe(false);
  });
});

describe("questions nobody prepared", () => {
  it("are read from every project, filtered and totalled by the server", async () => {
    const { outcomes } = await readAs(admin, [
      { op: "boq_items", args: { project: "all" }, group_by: ["project"], sum: ["amount"] },
      { op: "schedule", args: { project: "all" }, where: [{ column: "delay_days", op: "gt", value: 0 }], sort: { column: "delay_days", desc: true }, top: 3 },
      { op: "finish_dates", args: {} },
    ] as never);
    const [boq, late, finish] = outcomes as [Outcome, Outcome, Outcome];
    const portfolio = (await admin.get("/api/v1/portfolio").expect(200)).body.projects as { name: string; code: string; boqValue: string }[];
    // Projects other test files made before this one can have no BOQ items, so no rows and no total: the portfolio says 0.
    for (const p of portfolio) expect(Number(boq.rows.find((r) => r.project === p.name)?.amount ?? 0), p.code).toBeCloseTo(Number(p.boqValue), 1);
    const days = late.rows.map((r) => Number(r.delay_days));
    expect([days.length, [...days].sort((a, b) => b - a)]).toEqual([3, days]);
    const forecast = (await admin.get(`/api/v1/projects/${projects["SH17-W"]}/schedule/forecast`).expect(200)).body as { delayDays: number };
    expect(finish.rows.find((r) => r.code === "SH17-W")!.delay_days).toBe(forecast.delayDays);
  });
  it("find a place by the places it is in", async () => {
    const tree = (await admin.get(`/api/v1/projects/${projects["WFR-01"]}/locations`).expect(200)).body as { id: string; parentId: string | null; name: string; allocationCount: number }[];
    const leaf = tree.find((n) => n.allocationCount > 0 && n.parentId)!;
    const parent = tree.find((n) => n.id === leaf.parentId)!;
    const { outcomes } = await readAs(admin, [{ op: "item_position", args: { project: "WFR-01", by_location: true, search: `${parent.name}, ${leaf.name}` } }]);
    expect(outcomes[0]!.rows.length).toBeGreaterThan(0);
    for (const r of outcomes[0]!.rows) expect(r.location).toContain(`${parent.name} > ${leaf.name}`);
  });
  it("give the steps of the system only when asked how, and the week for what is due in it", async () => {
    await ask(admin, "How do I import a schedule from MS Project?");
    expect(llm.asked[0]!.system).toContain("Upload and check");
    expect(llm.asked[0]!.system).toMatch(/This week is \d{4}-\d{2}-\d{2} to/);
    llm.asked = [];
    await ask(admin, "Why did the schedule slip on both projects?");
    expect(llm.asked[0]!.system).not.toContain("Upload and check");
    llm.asked = [];
    await ask(admin, "Why can't I see the project RRW-01?");
    expect(llm.asked[0]!.system).toContain("not among those this person can open");
  });
  it("survive being nonsense, and a plan that is wrong is sent back with the reason", async () => {
    for (const q of ["????", "asdf qwer", "\n\n?", "🏗️", "'; drop table projects; --", "a".repeat(2000)]) expect((await ask(admin, q)).reply, q).toMatchObject({ action: "answer" });
    const { shown } = await readAs(admin, [{ op: "snags", args: { project: "all" }, where: [{ column: "colour", op: "eq", value: "red" }] }] as never);
    expect(shown).toContain("PLAN REJECTED: snags has no column colour; it has: project, code");
  });
});

describe("what a person may not see", () => {
  it("is not in the results, and not offered: money, for a role without it", async () => {
    const { outcomes } = await readAs(planner, [{ op: "portfolio_overview", args: {} }, { op: "item_position", args: { project: "WFR-01", gap: "not_measured" } }]);
    const [portfolio, items] = outcomes as [Outcome, Outcome];
    expect(portfolio.rows.length).toBeGreaterThan(0);
    for (const p of portfolio.rows) expect([p.contract_value, p.achieved_value]).toEqual([null, null]);
    expect(Object.values(portfolio.facts.company_money as object).every((v) => v === null)).toBe(true);
    expect(items.rows[0]!.gap_quantity).toBeGreaterThan(0);
    for (const i of items.rows) expect(i.gap_value).toBeNull();
    expect(llm.asked[0]!.system).toContain("HIDDEN FROM THIS PERSON: contract rates and amounts");
  });

  it("includes other companies: neither by name, id nor the project on screen", async () => {
    const foreign = projects["WFR-01"]!;
    for (const project of ["WFR-01", foreign]) {
      const { outcomes, shown } = await readAs(other, [{ op: "schedule", args: { project } }], { projectId: foreign });
      expect(outcomes[0]).toMatchObject({ ok: false });
      expect(shown).not.toContain("Whitefield");
    }
    expect(llm.asked[0]!.system).toContain("Project on screen: none");
    expect(llm.asked[0]!.system).not.toContain("Whitefield");
  });

  it("includes projects they are not a member of", async () => {
    await db.query(`create temp table kept as select pm.* from project_members pm join memberships m on m.id = pm.membership_id join identities i on i.id = m.identity_id where i.email = 'planner@navkar.demo' and pm.project_id = $1`, [projects["SH17-W"]]);
    await db.query(`delete from project_members where project_id = $1 and membership_id in (select membership_id from kept)`, [projects["SH17-W"]]);
    try {
      const { outcomes } = await readAs(planner, [{ op: "schedule", args: { project: projects["SH17-W"]! } }, { op: "portfolio_overview", args: {} }]);
      expect(outcomes[0]).toMatchObject({ ok: false });
      expect(outcomes[1]!.rows.map((r) => r.code)).toEqual(["WFR-01"]);
    } finally {
      await db.query(`insert into project_members select * from kept`);
    }
  });
});

describe("roles and access", () => {
  let site: Agent;
  beforeAll(async () => {
    site = await loginAs(app, "site@navkar.demo");
  });
  const told = async (agent: Agent, q: string) => {
    const r = await ask(agent, q);
    expect(llm.asked, q).toHaveLength(0);
    return r.reply?.message ?? r.error!;
  };
  it("are told as they are set, to whoever manages them", async () => {
    expect(await told(admin, "Can a site engineer delete snags?")).toMatch(/^\*\*No\.\*\* Site engineer may not delete on Snags/);
    expect(await told(admin, "Can the project manager delete snags?")).toMatch(/^\*\*Yes/);
    expect(await told(admin, "Show all roles")).toContain("Planning engineer");
    expect(await told(admin, "Who can delete snags?")).not.toContain("Site engineer");
    expect(await told(admin, "Who are the site engineers?")).toMatch(/\d+ site engineers?/);
    expect(await told(admin, "Who approves variations?")).toContain("**");
  });
  it("of others stay hidden from the rest, who see their own", async () => {
    expect(await told(site, "What access do I have?")).toContain("**Site engineer** has access to");
    expect(await told(site, "Can I delete snags?")).toMatch(/^\*\*No/);
    for (const q of ["What can a project manager do?", "Show all roles", "Who can delete snags?"]) expect(await told(site, q), q).toContain("shows only its own access");
    expect(await told(site, "Who is working on WFR-01?")).toContain("**");
    const { shown } = await readAs(site, [{ op: "people", args: {} }]);
    expect(shown).not.toMatch(/@navkar|\+91/);
  });
  it("of every project, asked for as project all, by someone who lists the company's people and someone who does not", async () => {
    for (const agent of [admin, site]) {
      const { outcomes } = await readAs(agent, [{ op: "people", args: { project: "all" } }, { op: "tasks", args: { project: "all" } }]);
      expect(outcomes.map((o) => [o.op, o.ok, o.error])).toEqual([["people", true, undefined], ["tasks", true, undefined]]);
      expect(outcomes[0]!.total_rows).toBeGreaterThan(0);
    }
  });
  it("refuse a site engineer at once what the role does not show", async () => {
    expect(await told(site, "Show vendor invoices on WFR-01")).toContain("does not allow");
    expect(await told(site, "How much have we received on WFR-01?")).toContain("Your role does not show");
  });
});

describe("known questions", () => {
  const known = async (q: string, body: object = {}) => {
    const r = await ask(admin, q, body);
    expect(llm.asked, q).toHaveLength(0);
    return r.reply!;
  };
  it("are answered from the records without a model", async () => {
    llm.configured = false;
    const road = { projectId: projects["SH17-W"] };
    const status = await known("How is SH-17 Widening doing?");
    const screen = (await admin.get("/api/v1/portfolio").expect(200)).body.projects.find((p: { code: string }) => p.code === "SH17-W");
    expect(status.message).toContain(`${screen.progressPercent}% achieved against ${screen.plannedPercent}% planned`);
    expect((await known("Which projects are behind?")).message).toContain("SH-17 Widening");
    expect((await known("Which activities are late on WFR-01?")).message).toContain("Whitefield Residences");
    expect((await known("Which activities are late?", road)).tables[0]!.rows.length).toBeGreaterThan(0);
    expect((await known("Which locations are behind?", road)).message).toContain("points** behind");
    expect((await known("Show open snags", road)).message).toContain("SNG-");
    for (const q of ["Which tasks are overdue?", "What are my tasks?", "What is waiting for my approval?"]) expect((await known(q)).message, q).toBeTruthy();
    expect((await known("What data is missing?", road)).message).toContain("SH-17");
    expect((await known("What is retention?")).message).toContain("held back");
    expect((await known("what does critical path mean")).message).toContain("slack");
  });
  it("compare the months of every project, as the S-curve screen has them", async () => {
    llm.configured = false;
    const { message, tables } = await known("What is the overall progress of each project this month versus last month?");
    expect(tables[0]!.rows.length).toBe(Object.keys(projects).length);
    const curve = (await admin.get(`/api/v1/projects/${projects["SH17-W"]}/progress/curve`).expect(200)).body as { currentMonth: string; achievedPercentToDate: number; months: { month: string; achievedPercent: number }[] };
    const now = curve.months.findIndex((m) => m.month === curve.currentMonth);
    const end = (i: number) => curve.months[i]?.achievedPercent ?? 0;
    const one = (n: number) => Math.round(n * 10) / 10;
    const row = tables[0]!.rows.find((r) => r[1] === "SH17-W")!;
    expect(row.slice(2, 4)).toEqual([one(curve.achievedPercentToDate - end(now - 1)), one(end(now - 1) - end(now - 2))]);
    expect(message).toContain(`Now ${one(curve.achievedPercentToDate)}% achieved`);
    expect((await known("Compare the progress of SH17-W this month with last month")).tables[0]!.rows).toEqual([row]);
  });
  it("answer every subject of the dictionary for every system role, or say why not", async () => {
    const seen: string[] = [];
    for (const email of ["admin@navkar.demo", "pm@navkar.demo", "site@navkar.demo"]) {
      const agent = await loginAs(app, email);
      for (const entry of DICTIONARY) {
        llm.asked = [];
        const { reply, error } = await ask(agent, `Show ${entry.words[0]!.replace(/_/g, " ")}`, { projectId: projects["SH17-W"] });
        const text = reply?.message ?? error!;
        seen.push(`${email.split("@")[0]} ${entry.id}: ${text.slice(0, 420)}`);
        expect(llm.asked, entry.id).toHaveLength(0);
        expect(text, entry.id).toBeTruthy();
        expect(text, entry.id).not.toMatch(/undefined|NaN|could not (be read|answer)|\bnull\b/);
      }
    }
    // The site engineer sees no amounts.
    expect(seen.filter((x) => x.startsWith("site") && x.includes("₹"))).toEqual([]);
    if (process.env.PRINT_ANSWERS) (await import("node:fs")).writeFileSync(process.env.PRINT_ANSWERS, seen.join("\n---\n"));
  });
  it("go to the model when they say anything more", async () => {
    for (const q of ["Which activities are late because of Ravi?", "How is SH17-W doing compared with WFR-01?", "What is the weather?"]) {
      llm.asked = [];
      await ask(admin, q);
      expect(llm.asked.length, q).toBe(1);
    }
    const why = await ask(admin, "Why is SH17-W delayed?");
    expect(why.events.filter((e) => e.name === "stage").map((e) => (e.data as { name: string }).name)).toEqual(["querying", "explaining"]);
  });
  it("say so when there is no model for the rest", async () => {
    llm.configured = false;
    expect((await ask(admin, "Compare both projects")).error).toContain("not set up yet");
    const which = (await ask(admin, "Which activities are late?")).reply!;
    expect(which.action).toBe("clarify");
    const q = which.questions[0]!;
    expect((await ask(admin, `Which activities are late?\n${q.question} ${q.options[0]}`)).reply).toMatchObject({ action: "answer", message: expect.stringContaining(` on ${q.options[0]}`) });
    expect((await ask(admin, `Which activities are late?\n${q.question} All projects`)).reply!.message).toContain("across all projects");
    // Both the question asked back and the answer to it can be read later.
    const [last, , first] = (await admin.get("/api/v1/assistant/questions").expect(200)).body as AssistantRecord[];
    expect(first).toMatchObject({ action: "clarify", answer: expect.stringMatching(/^Which project\? \(/) });
    expect(last!.question).toBe("Which activities are late?\nWhich project? All projects");
  });
});

describe("the history", () => {
  it("is a person's own, and the company's for its admin", async () => {
    await ask(planner, "What is a snag?");
    const of = async (a: Agent) => (await a.get("/api/v1/assistant/questions").expect(200)).body as AssistantRecord[];
    expect(new Set((await of(planner)).map((r) => r.askedBy))).toEqual(new Set(["Kavya Nair"]));
    // An admin sees their own questions too, and the company's usage, never what others asked (ADR 0045).
    expect(new Set((await of(admin)).map((r) => r.askedBy))).toEqual(new Set(["Anita Rao"]));
    expect(new Set((await of(other)).map((r) => r.askedBy))).toEqual(new Set(["Other Owner"]));
    const usage = (await admin.get("/api/v1/assistant/usage").expect(200)).body as { questions: number };
    expect(usage.questions).toBeGreaterThan((await of(admin)).length);
    await planner.get("/api/v1/assistant/usage").expect(403);
  });
  it("leaves out an answer once the person has lost a right they had when asking, and shows it again when it is back", async () => {
    await ask(planner, "What is a snag?");
    const latest = async () => ((await planner.get("/api/v1/assistant/questions").expect(200)).body as AssistantRecord[])[0]!;
    expect([(await latest()).question, (await latest()).hidden]).toEqual(["What is a snag?", undefined]);
    const [{ permissions }] = (await db.query(`select permissions from roles where key = 'planning_engineer' limit 1`)).rows as [{ permissions: Record<string, string[]> }];
    const module = Object.keys(permissions).find((k) => k !== "assistant")!;
    await db.query(`update roles set permissions = permissions - $1::text where key = 'planning_engineer'`, [module]);
    try {
      expect(await latest()).toMatchObject({ question: "What is a snag?", answer: "", hidden: true });
    } finally {
      await db.query(`update roles set permissions = permissions || $1::jsonb where key = 'planning_engineer'`, [JSON.stringify({ [module]: permissions[module] })]);
    }
    expect((await latest()).answer).not.toBe("");
  });
  it("limits the model tokens of a person per day, not the known questions", async () => {
    llm.tokens = 600_000;
    expect((await ask(other, "Something long")).error).toBeNull();
    expect((await ask(other, "Something more")).error).toContain("today's share");
    expect((await ask(other, "What is a snag?")).reply).toMatchObject({ action: "answer" });
    expect((await ask(planner, "Something else")).error).toBeNull();
  });
});

describe("conversations", () => {
  // The daily share is read from the token ledger, and the test before used it up.
  beforeAll(async () => {
    llm.tokens = 100;
    await db.query("delete from assistant_token_use");
  });

  const conversationOf = (r: Awaited<ReturnType<typeof ask>>) => {
    expect(r.events[0]!.name).toBe("conversation");
    return (r.events[0]!.data as { id: string }).id;
  };

  it("are kept, carried on with their earlier turns read from the database, and opened again", async () => {
    const first = await ask(planner, "What is a snag?");
    const id = conversationOf(first);
    llm.asked = [];
    llm.replies = [{ action: "answer", message: "Because it holds back the handover.", questions: [] }];
    const second = await ask(planner, "and why does that matter for us?", { conversationId: id });
    expect(conversationOf(second)).toBe(id);
    expect(llm.asked[0]!.turns.slice(0, 2)).toEqual([{ role: "user", text: "What is a snag?" }, { role: "model", text: first.reply!.message }]);

    const list = (await planner.get("/api/v1/assistant/conversations").expect(200)).body as { id: string; title: string }[];
    expect(list[0]).toMatchObject({ id, title: "What is a snag?" });
    const open = (await planner.get(`/api/v1/assistant/conversations/${id}`).expect(200)).body as { messages: { from: string; text?: string; reply?: { message: string } }[] };
    expect(open.messages.map((m) => m.from)).toEqual(["user", "bot", "user", "bot"]);
    expect(open.messages[3]!.reply!.message).toBe("Because it holds back the handover.");
  });

  it("are the person's own: no one else opens, carries on or deletes one", async () => {
    const id = conversationOf(await ask(planner, "What is a snag?"));
    await admin.get(`/api/v1/assistant/conversations/${id}`).expect(404);
    await other.get(`/api/v1/assistant/conversations/${id}`).expect(404);
    await admin.delete(`/api/v1/assistant/conversations/${id}`).expect(404);
    expect((await ask(admin, "and then?", { conversationId: id })).error).toContain("no longer kept");
    await planner.get("/api/v1/assistant/conversations/not-a-uuid").expect(400);
    await planner.delete(`/api/v1/assistant/conversations/${id}`).expect(204);
    await planner.get(`/api/v1/assistant/conversations/${id}`).expect(404);
  });

  it("hide an answer, and leave its turn out of the model's, once the person has lost a right they had", async () => {
    const id = conversationOf(await ask(planner, "What is a snag?"));
    const [{ permissions }] = (await db.query(`select permissions from roles where key = 'planning_engineer' limit 1`)).rows as [{ permissions: Record<string, string[]> }];
    const module = Object.keys(permissions).find((k) => k !== "assistant")!;
    await db.query(`update roles set permissions = permissions - $1::text where key = 'planning_engineer'`, [module]);
    try {
      const open = (await planner.get(`/api/v1/assistant/conversations/${id}`).expect(200)).body as { messages: { from: string; hidden?: boolean; reply?: { message: string } }[] };
      expect(open.messages[1]).toMatchObject({ from: "bot", hidden: true, reply: { message: "" } });
      llm.asked = [];
      await ask(planner, "and why does that matter for us?", { conversationId: id });
      expect(llm.asked[0]!.turns.map((t) => t.text)).not.toContain("A snag");
      expect(llm.asked[0]!.turns).toHaveLength(1);
    } finally {
      await db.query(`update roles set permissions = permissions || $1::jsonb where key = 'planning_engineer'`, [JSON.stringify({ [module]: permissions[module] })]);
    }
  });

  it("do not give the daily share of tokens back when deleted", async () => {
    llm.tokens = 600_000;
    try {
      const used = await ask(admin, "Something long for the share");
      expect(used.error).toBeNull();
      await admin.delete(`/api/v1/assistant/conversations/${conversationOf(used)}`).expect(204);
      expect((await ask(admin, "Something more")).error).toContain("today's share");
    } finally {
      llm.tokens = 100;
      await db.query("delete from assistant_token_use");
    }
  });

  it("are removed 90 days after their last question, with their questions", async () => {
    const old = conversationOf(await ask(planner, "What is a snag?"));
    const recent = conversationOf(await ask(planner, "What is a snag?"));
    await db.query(`update assistant_conversations set last_question_at = now() - interval '91 days' where id = $1`, [old]);
    // Token use is needed for a day only.
    await db.query(`insert into assistant_token_use (tenant_id, identity_id, used_at, tokens) select tenant_id, identity_id, now() - interval '3 days', 5 from assistant_questions limit 1`);
    expect(await app.get(AssistantRetention).run()).toBe(1);
    expect((await db.query(`select count(*)::int as n from assistant_token_use where used_at < now() - interval '2 days'`)).rows[0]).toEqual({ n: 0 });
    await planner.get(`/api/v1/assistant/conversations/${old}`).expect(404);
    await planner.get(`/api/v1/assistant/conversations/${recent}`).expect(200);
    expect((await db.query(`select count(*)::int as n from assistant_questions where conversation_id = $1`, [old])).rows[0]).toEqual({ n: 0 });
  });
});

