import { type INestApplication } from "@nestjs/common";
import { DEFAULT_SETTINGS, type Settings } from "@pmis/shared";
import { Client } from "pg";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { createTestApp, loginAs, siteDay } from "./helpers";

type Agent = Awaited<ReturnType<typeof loginAs>>;
interface Expense {
  id: string;
  category: string;
  categoryLabel: string;
}

/** Expense categories: a list per company and project, with "Other" named by the person recording. */
describe("expense categories", () => {
  let app: INestApplication;
  let admin: Agent;
  let pm: Agent;
  let site: Agent;
  let db: Client;
  let projectId: string;
  // Company settings as seeded, put back after each test: other test files share the company.
  let seeded: unknown;
  const url = (p: string) => `/api/v1/projects/${projectId}${p}`;
  const body = (category: string, extra: Record<string, unknown> = {}) => ({ category, description: "Test cost", amount: "100", expenseDate: siteDay(0), ...extra });
  const categories = async () => ((await pm.get(url("/settings")).expect(200)).body as { effective: Settings }).effective.expenseCategories;
  const setCategories = (list: unknown[]) => pm.patch(url("/settings")).send({ set: { expenseCategories: list } });

  const newProject = async (code: string) => (await pm.post("/api/v1/projects").send({ code, name: `Category Tower ${code}`, vertical: "building" }).expect(201)).body.id as string;
  const setCompanyCategories = (list: unknown[]) => admin.patch("/api/v1/settings").send({ set: { expenseCategories: list } });
  const builtIn = DEFAULT_SETTINGS.expenseCategories;
  const issue = (message: string) => expect.arrayContaining([expect.objectContaining({ message })]);

  beforeAll(async () => {
    app = await createTestApp();
    admin = await loginAs(app, "admin@navkar.demo");
    pm = await loginAs(app, "pm@navkar.demo");
    site = await loginAs(app, "site@navkar.demo");
    db = new Client({ connectionString: process.env.DATABASE_URL });
    await db.connect();
    seeded = (await db.query(`select settings from tenants where code = 'navkar'`)).rows[0].settings;
    projectId = await newProject("T-EXCAT");
  });
  // Their expenses go too: one in a category the company no longer has would refuse every later company settings save.
  afterEach(async () => {
    await db.query(`delete from expenses where project_id in (select id from projects where code like 'T-EXCAT-%')`);
    await db.query(`update tenants set settings = $1 where code = 'navkar'`, [seeded]);
  });
  afterAll(async () => {
    await db.end();
    await app.close();
  });

  it("offers the built-in list and asks for a name under Other", async () => {
    const diesel = (await pm.post(url("/expenses")).send(body("diesel")).expect(201)).body as Expense;
    expect(diesel.categoryLabel).toBe("Diesel");
    await pm.post(url("/expenses")).send(body("other")).expect(400);
    const named = (await pm.post(url("/expenses")).send(body("other", { categoryName: "Guest house" })).expect(201)).body as Expense;
    expect(named).toMatchObject({ category: "other", categoryLabel: "Guest house" });
    await pm.post(url("/expenses")).send(body("nonsense")).expect(400);
  });

  it("lets a project add, rename and retire categories", async () => {
    const list = await categories();
    await setCategories([...list.map((c) => (c.key === "petrol" ? { ...c, active: false } : c)), { label: "Water tanker", active: true }]).expect(200);
    const made = (await pm.post(url("/expenses")).send(body("water_tanker")).expect(201)).body as Expense;
    expect(made.categoryLabel).toBe("Water tanker");
    await pm.post(url("/expenses")).send(body("petrol")).expect(400);
  });

  it("keeps a category that an expense uses, and keeps Other", async () => {
    const list = await categories();
    await setCategories(list.filter((c) => c.key !== "diesel")).expect(400);
    await setCategories(list.map((c) => (c.key === "other" ? { ...c, active: false } : c))).expect(400);
  });

  it("follows the company list until the project sets its own, and again after a reset", async () => {
    projectId = await newProject("T-EXCAT-2");
    const company = (await setCompanyCategories([...builtIn, { label: "Crane hire", active: true }]).expect(200)).body as { effective: Settings };
    expect(company.effective.expenseCategories.map((c) => c.label)).toContain("Crane hire");
    expect(await categories()).toEqual(company.effective.expenseCategories);
    await pm.post(url("/expenses")).send(body("crane_hire")).expect(201);

    await setCategories([...(await categories()).map((c) => (c.key === "crane_hire" ? { ...c, label: "Crane" } : c)), { label: "Night guard", active: true }]).expect(200);
    const listed = (await pm.get(url("/expenses")).expect(200)).body as Expense[];
    expect(listed.map((e) => e.categoryLabel)).toEqual(["Crane"]);
    expect((await categories()).map((c) => c.key)).toContain("night_guard");
    // The project's list is its own: the company's does not have the new category.
    expect(((await admin.get("/api/v1/settings").expect(200)).body as { effective: Settings }).effective.expenseCategories).toEqual(company.effective.expenseCategories);

    await pm.patch(url("/settings")).send({ reset: ["expenseCategories"] }).expect(200);
    expect(await categories()).toEqual(company.effective.expenseCategories);
  });

  it("lets a site engineer record expenses, a named Other included, but not change the lists", async () => {
    projectId = await newProject("T-EXCAT-3");
    await db.query(
      `insert into project_members (tenant_id, project_id, membership_id)
       select m.tenant_id, $1, m.id from memberships m join identities i on i.id = m.identity_id where i.email = 'site@navkar.demo'`,
      [projectId],
    );
    await site.post(url("/expenses")).send(body("diesel")).expect(201);
    const named = (await site.post(url("/expenses")).send(body("other", { categoryName: "Guest house" })).expect(201)).body as Expense;
    expect(named).toMatchObject({ category: "other", categoryLabel: "Guest house" });
    const list = [...builtIn, { label: "Mine", active: true }];
    await site.patch(url("/settings")).send({ set: { expenseCategories: list } }).expect(403);
    await site.patch("/api/v1/settings").send({ set: { expenseCategories: list } }).expect(403);
    // The company list is the admin's.
    await pm.patch("/api/v1/settings").send({ set: { expenseCategories: list } }).expect(403);
  });

  it("keeps the name of Other, and stores it last", async () => {
    projectId = await newProject("T-EXCAT-4");
    const renamed = builtIn.map((c) => (c.key === "other" ? { ...c, label: "Anything else" } : c));
    for (const save of [setCategories, setCompanyCategories]) {
      const refused = await save(renamed).expect(400);
      expect(refused.body.message).toBe("The Other category cannot be renamed");
      const saved = (await save([...builtIn, { label: "Water tanker", active: true }]).expect(200)).body as { overrides: Partial<Settings>; effective: Settings };
      expect(saved.overrides.expenseCategories!.slice(-2).map((c) => c.key)).toEqual(["water_tanker", "other"]);
      expect(saved.effective.expenseCategories).toEqual(saved.overrides.expenseCategories);
    }
  });

  it("asks for the name of a category, not of a reason", async () => {
    const blank = await setCategories([...builtIn, { label: " ", active: true }]).expect(400);
    expect(blank.body.issues).toEqual(issue("Give the category a name"));
    const reason = await pm.patch(url("/settings")).send({ set: { varianceReasons: [...DEFAULT_SETTINGS.varianceReasons, { label: " ", active: true }] } }).expect(400);
    expect(reason.body.issues).toEqual(issue("Give the reason a name"));
  });

  it("says how to go back to the company list when expenses use a category of the project's own", async () => {
    projectId = await newProject("T-EXCAT-5");
    await setCategories([...builtIn, { label: "Water tanker", active: true }]).expect(200);
    await pm.post(url("/expenses")).send(body("water_tanker")).expect(201);
    // Removing it from the project's own list is the usual case.
    const removed = await setCategories([...builtIn]).expect(400);
    expect(removed.body.message).toBe("This project has expenses with the expense category water_tanker. Retire it instead of removing it.");

    const reset = () => pm.patch(url("/settings")).send({ reset: ["expenseCategories"] });
    const refused = await reset().expect(400);
    expect(refused.body.message).toBe(
      "This project has expenses in categories that are not in the company list: Water tanker. Keep the project's own list, or first add them to the company list under the same names.",
    );
    // What the message says works: the same name gets the same key.
    await setCompanyCategories([...builtIn, { label: "Water tanker", active: true }]).expect(200);
    await reset().expect(200);
    const listed = (await pm.get(url("/expenses")).expect(200)).body as Expense[];
    expect(listed.map((e) => [e.category, e.categoryLabel])).toEqual([["water_tanker", "Water tanker"]]);
  });

  it("does not suggest adding a category to the company list when its name would get another key there", async () => {
    projectId = await newProject("T-EXCAT-6");
    const made = (await setCategories([...builtIn, { label: "Water tanker", active: true }]).expect(200)).body as { effective: Settings };
    await pm.post(url("/expenses")).send(body("water_tanker")).expect(201);
    await setCategories(made.effective.expenseCategories.map((c) => (c.key === "water_tanker" ? { ...c, label: "Tanker hire" } : c))).expect(200);
    const refused = await pm.patch(url("/settings")).send({ reset: ["expenseCategories"] }).expect(400);
    expect(refused.body.message).toBe("This project has expenses in categories that are not in the company list: Tanker hire. Keep the project's own list.");
  });

  /**
   * An expense and a settings save that removes its category, side by side. A second connection holds a lock, so each
   * test decides which of the two gets through first.
   */
  describe("while the category is being removed", () => {
    let holder: Client;
    let holderPid: number;
    const withCrane = [...builtIn, { key: "crane_hire", label: "Crane hire", active: true }];

    beforeAll(async () => {
      projectId = await newProject("T-EXCAT-7");
      holder = new Client({ connectionString: process.env.DATABASE_URL });
      await holder.connect();
      holderPid = (await holder.query(`select pg_backend_pid() as pid`)).rows[0].pid;
    });
    afterEach(async () => {
      await holder.query("rollback");
      await db.query(`update projects set settings = '{}' where id = $1`, [projectId]);
    });
    afterAll(async () => {
      await holder.end();
    });

    /** Waits until `request` waits for a lock held by `pid`, and returns the waiting connection; null when the request was answered instead. */
    async function blockedBy(pid: number, request: Promise<unknown>): Promise<number | null> {
      let answered = false;
      void request.finally(() => (answered = true)).catch(() => undefined);
      for (;;) {
        const waiting = (await db.query(`select pid from pg_stat_activity where datname = current_database() and $1 = any(pg_blocking_pids(pid))`, [pid])).rows[0] as { pid: number } | undefined;
        if (waiting) return waiting.pid;
        if (answered) return null;
        await new Promise((r) => setTimeout(r, 20));
      }
    }
    /** Sends a request now; supertest otherwise waits until it is awaited. */
    const send = (r: ReturnType<Agent["get"]>) => r.then((res) => res);
    const draft = async () => ((await pm.post(url("/expenses")).send(body("diesel")).expect(201)).body as Expense).id;

    it.each(["create", "update"])("refuses the removal when the expense comes first (%s)", async (how) => {
      await setCompanyCategories(withCrane).expect(200);
      const id = how === "update" ? await draft() : null;
      // The expense stops part way: at its number when created, at its row when updated.
      await holder.query("begin");
      if (id) await holder.query(`select id from expenses where id = $1 for update`, [id]);
      else await holder.query(`select pg_advisory_xact_lock(hashtextextended($1, 0))`, [`expenses:${projectId}`]);
      const expense = send(id ? pm.put(url(`/expenses/${id}`)).send(body("crane_hire")) : pm.post(url("/expenses")).send(body("crane_hire")));
      const expensePid = await blockedBy(holderPid, expense);
      expect(expensePid).not.toBeNull();
      const removal = send(setCompanyCategories([...builtIn]));
      const removalWaited = await blockedBy(expensePid!, removal);
      await holder.query("rollback");

      expect((await expense).status).toBe(id ? 200 : 201);
      const removed = await removal;
      expect([removed.status, removed.body.message]).toEqual([400, "Project T-EXCAT-7 has expenses with the expense category crane_hire. Retire it instead of removing it."]);
      expect(removalWaited).not.toBeNull();
      // Company settings can still be saved.
      await admin.patch("/api/v1/settings").send({ set: { aiVarianceThresholdPts: 9 } }).expect(200);
    });

    it.each([
      ["create", "company"],
      ["update", "company"],
      ["create", "project"],
      ["update", "project"],
    ])("refuses the expense when the removal comes first (%s, %s list)", async (how, scope) => {
      if (scope === "company") await setCompanyCategories(withCrane).expect(200);
      else await setCategories(withCrane).expect(200);
      const id = how === "update" ? await draft() : null;
      // A settings save that has written its change and not committed yet, with the locks it takes.
      await holder.query("begin");
      await holder.query(`select id from tenants where code = 'navkar' for no key update`);
      if (scope === "company") await holder.query(`update tenants set settings = settings - 'expenseCategories' where code = 'navkar'`);
      else await holder.query(`update projects set settings = settings - 'expenseCategories' where id = $1`, [projectId]);
      const expense = send(id ? pm.put(url(`/expenses/${id}`)).send(body("crane_hire")) : pm.post(url("/expenses")).send(body("crane_hire")));
      const waited = await blockedBy(holderPid, expense);
      await holder.query("commit");

      const refused = await expense;
      expect([refused.status, refused.body.message]).toEqual([400, "Choose a category from the project's list"]);
      expect(waited).not.toBeNull();
    });
  });
});
