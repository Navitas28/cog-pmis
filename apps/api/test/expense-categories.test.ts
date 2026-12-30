import { type INestApplication } from "@nestjs/common";
import { type Settings } from "@pmis/shared";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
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
  let pm: Agent;
  let projectId: string;
  const url = (p: string) => `/api/v1/projects/${projectId}${p}`;
  const body = (category: string, extra: Record<string, unknown> = {}) => ({ category, description: "Test cost", amount: "100", expenseDate: siteDay(0), ...extra });
  const categories = async () => ((await pm.get(url("/settings")).expect(200)).body as { effective: Settings }).effective.expenseCategories;
  const setCategories = (list: unknown[]) => pm.patch(url("/settings")).send({ set: { expenseCategories: list } });

  beforeAll(async () => {
    app = await createTestApp();
    pm = await loginAs(app, "pm@navkar.demo");
    projectId = (await pm.post("/api/v1/projects").send({ code: "T-EXCAT", name: "Category Tower", vertical: "building" }).expect(201)).body.id;
  });
  afterAll(async () => {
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
});
