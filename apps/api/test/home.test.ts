import { type INestApplication } from "@nestjs/common";
import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestApp, loginAs } from "./helpers";

type Agent = Awaited<ReturnType<typeof loginAs>>;
interface HomeProject {
  id: string;
  code: string;
  progressPercent: number;
  plannedPercent: number | null;
  health: string;
  aiFlags: number;
  pendingReview: number;
  overdueActions: number;
  period: { id: string; start: string; end: string; status: string; targetValue: number; achievedValue: number; behind: number } | null;
}
interface Home {
  today: string;
  projects: HomeProject[];
  money: { contractValue: number; workDone: number; billed: number; certified: number; received: number; paid: number; receivable: number; netCash: number };
  attention: { kind: string; projectId: string; count: number }[];
}

/** Portfolio home (domain model 19): project status, money position and what needs attention, from the same records as the project screens. */
describe("portfolio home", () => {
  let app: INestApplication;
  let admin: Agent;
  let pm: Agent;
  let other: Agent;
  let db: Client;

  beforeAll(async () => {
    app = await createTestApp();
    admin = await loginAs(app, "admin@navkar.demo");
    pm = await loginAs(app, "pm@navkar.demo");
    other = await loginAs(app, "owner@otherco.demo");
    db = new Client({ connectionString: process.env.DATABASE_URL });
    await db.connect();
  });
  afterAll(async () => {
    await db.end();
    await app.close();
  });

  it("shows each demo project behind plan, with planned progress from the baseline", async () => {
    const home = (await admin.get("/api/v1/portfolio").expect(200)).body as Home;
    const codes = home.projects.map((p) => p.code);
    expect(codes).toEqual(expect.arrayContaining(["WFR-01", "SH17-W"]));
    for (const code of ["WFR-01", "SH17-W"]) {
      const p = home.projects.find((x) => x.code === code)!;
      const curve = (await admin.get(`/api/v1/projects/${p.id}/progress/curve`).expect(200)).body as { plannedPercentToDate: number };
      expect(p.plannedPercent).toBeCloseTo(curve.plannedPercentToDate, 0);
      // The seed runs actual work behind the plan.
      expect(p.progressPercent).toBeLessThan(p.plannedPercent!);
      expect(["delayed", "critical", "on_track"]).toContain(p.health);
    }
  });

  it("adds up the money position from bills and receipts", async () => {
    const home = (await admin.get("/api/v1/portfolio").expect(200)).body as Home;
    const ids = home.projects.map((p) => p.id);
    const cash = await db.query(`select basis, sum(amount)::float8 as v from cash_transactions where project_id = any($1) group by basis`, [ids]);
    const by = Object.fromEntries(cash.rows.map((r) => [r.basis, Number(r.v)]));
    // Billed: each contract's latest bill sent to the customer (drafts and bills waiting for approval are not billed yet); receivable: certified bills less what was received against them.
    const bills = await db.query(`select status, claimed_amount::float8 as claimed, certified_amount::float8 as certified, net_payable::float8 as net,
      (select coalesce(sum(amount), 0) from cash_transactions c where c.bill_id = b.id)::float8 as receipts,
      number = (select max(number) from running_bills x where x.contract_id = b.contract_id and x.status in ('claimed', 'certified')) as last
      from running_bills b where project_id = any($1)`, [ids]);
    const rows = bills.rows as { status: string; claimed: number; certified: number; net: number; receipts: number; last: boolean }[];
    const latestCertified = await db.query(`select sum(certified_amount)::float8 as v from running_bills b where project_id = any($1) and number = (select max(number) from running_bills x where x.contract_id = b.contract_id and x.status = 'certified')`, [ids]);
    expect(home.money.billed).toBeCloseTo(rows.filter((b) => b.last).reduce((t, b) => t + b.claimed, 0), 0);
    expect(home.money.certified).toBeCloseTo(Number(latestCertified.rows[0].v), 0);
    expect(home.money.received).toBeCloseTo(by.received, 0);
    expect(home.money.paid).toBeCloseTo(by.paid, 0);
    expect(home.money.receivable).toBeCloseTo(rows.filter((b) => b.status === "certified").reduce((t, b) => t + b.net - b.receipts, 0), 0);
    expect(home.money.receivable).toBeGreaterThan(0);
    expect(home.money.netCash).toBeCloseTo(by.received - by.paid, 0);
  });

  it("lists overdue recovery actions, AI disagreements and periods waiting to close", async () => {
    const home = (await admin.get("/api/v1/portfolio").expect(200)).body as Home;
    const building = home.projects.find((p) => p.code === "WFR-01")!;
    // The seed leaves one overdue recovery action per demo project.
    expect(building.overdueActions).toBeGreaterThanOrEqual(1);
    expect(home.attention).toContainEqual(expect.objectContaining({ kind: "overdue_action", projectId: building.id }));
    expect(home.attention.some((a) => a.kind === "ai_variance" || a.kind === "pending_review")).toBe(true);
    for (const p of home.projects) {
      const waiting = p.period?.status === "open" && p.period.end < home.today;
      expect(home.attention.some((a) => a.kind === "period_to_close" && a.projectId === p.id)).toBe(waiting);
    }
  });

  it("shows only the caller's projects, inside the tenant", async () => {
    const mine = (await pm.get("/api/v1/portfolio").expect(200)).body as Home;
    expect(mine.projects.map((p) => p.code)).toEqual(expect.arrayContaining(["SH17-W", "WFR-01"]));
    expect(mine.projects.map((p) => p.code)).not.toContain("OC-01");
    const theirs = (await other.get("/api/v1/portfolio").expect(200)).body as Home;
    expect(theirs.projects.map((p) => p.code)).toEqual(["OC-01"]);
    expect(theirs.projects[0]).toMatchObject({ health: "no_plan", plannedPercent: null, period: null });
    expect(theirs.money.received).toBe(0);
  });
});
