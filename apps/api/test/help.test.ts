import fs from "node:fs";
import path from "node:path";
import { type INestApplication } from "@nestjs/common";
import type { HelpChecklist, HelpGuide, HelpGuideSummary, HelpSample, HelpSearchHit, HelpTeamProgress } from "@pmis/shared";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDb } from "../src/db/client";
import { createTenant, createUser, tenantInput, userInput } from "../src/db/onboarding";
import { findRepoRoot } from "../src/env";
import { loadGuideLibrary } from "../src/help/guides";
import { createTestApp } from "./helpers";

type Agent = ReturnType<typeof request.agent>;

/** Signs in with a phone code, as a tester does (ADR 0016); tests read the code from the answer. */
async function loginByPhone(app: INestApplication, phone: string): Promise<Agent> {
  const agent = request.agent(app.getHttpServer());
  const sent = await agent.post("/api/v1/auth/otp/request").send({ phone }).expect(200);
  await agent.post("/api/v1/auth/otp/verify").send({ phone, code: sent.body.devCode }).expect(200);
  return agent;
}

/** Every help endpoint, as [method, path]. */
const ENDPOINTS: [method: "get" | "put", url: string][] = [
  ["get", "/api/v1/help/guides"],
  ["get", "/api/v1/help/guides/05-boq-import"],
  ["get", "/api/v1/help/search?q=boq"],
  ["get", "/api/v1/help/routes"],
  ["get", "/api/v1/help/samples"],
  ["get", "/api/v1/help/samples/sample-building-boq.xlsx"],
  ["get", "/api/v1/help/checklist"],
  ["put", "/api/v1/help/checklist/05"],
  ["get", "/api/v1/help/checklist/team"],
];

/**
 * The help module (ADR 0028, ADR 0029): tester guides, sample files and the test checklist, for users of test
 * companies only. Companies are made the way testers make them, with tenant:create --test and user:create.
 */
describe("help module", () => {
  const { db, pool } = createDb(process.env.DATABASE_URL);
  let app: INestApplication;
  let admin: Agent;
  let pm: Agent;
  let engineer: Agent;
  let otherAdmin: Agent;
  let customer: Agent;
  let tenantId: string;

  const company = async (code: string, phone: string, test: boolean) => {
    const args = ["--code", code, "--name", `${code} Builders`, "--admin-name", `${code} Admin`, "--admin-email", `admin@${code}.test`, "--admin-phone", phone];
    return (await createTenant(db, tenantInput(test ? [...args, "--test"] : args, {}))).tenantId;
  };
  const person = (code: string, role: string, name: string, phone: string) =>
    createUser(db, userInput(["--company", code, "--role", role, "--name", name, "--email", `${role}@${code}.test`, "--phone", phone], {}));

  beforeAll(async () => {
    app = await createTestApp();
    tenantId = await company("help-testers", "98223 00001", true);
    await person("help-testers", "project_manager", "Bala PM", "98223 00002");
    await person("help-testers", "site_engineer", "Chitra Engineer", "98223 00003");
    await company("help-others", "98223 00011", true);
    await company("help-customer", "98223 00021", false);
    admin = await loginByPhone(app, "+919822300001");
    pm = await loginByPhone(app, "+919822300002");
    engineer = await loginByPhone(app, "+919822300003");
    otherAdmin = await loginByPhone(app, "+919822300011");
    customer = await loginByPhone(app, "+919822300021");
  });

  afterAll(async () => {
    await app.close();
    await pool.end();
  });

  const call = (agent: Agent | ReturnType<typeof request>, [method, url]: (typeof ENDPOINTS)[number]) =>
    method === "put" ? agent.put(url).send({ status: "passed" }) : agent.get(url);

  describe("who sees it", () => {
    it("tells the session whether its company is a test company", async () => {
      expect((await engineer.get("/api/v1/auth/me").expect(200)).body.tenant).toMatchObject({ test: true, demo: false });
      expect((await customer.get("/api/v1/auth/me").expect(200)).body.tenant).toMatchObject({ test: false });
    });

    it("answers 401 to a signed-out caller on every endpoint", async () => {
      for (const endpoint of ENDPOINTS) expect((await call(request(app.getHttpServer()), endpoint)).status, endpoint.join(" ")).toBe(401);
    });

    it("answers 404 on every endpoint to the admin of a company that is not a test company, as if it were not there", async () => {
      for (const endpoint of ENDPOINTS) expect((await call(customer, endpoint)).status, endpoint.join(" ")).toBe(404);
      expect(await pool.query(`select count(*)::int as n from help_checklist_entries`).then((r) => r.rows[0].n)).toBe(0);
    });
  });

  describe("guides", () => {
    it("lists every guide to any role of a test company, README first and the steps in id order", async () => {
      const guides = (await engineer.get("/api/v1/help/guides").expect(200)).body as HelpGuideSummary[];
      expect(guides[0]).toEqual({ slug: "README", title: "Guides for testers", track: "reference", stepId: null });
      expect(guides).toContainEqual({ slug: "05-boq-import", title: "BOQ Excel import wizard", track: "walkthrough", stepId: "05" });
      expect(guides).toContainEqual({ slug: "director", title: "Director (the Admin role)", track: "role", stepId: null });
      expect(guides).toContainEqual(expect.objectContaining({ slug: "known-gaps", track: "reference" }));
      expect(guides.some((g) => g.slug === "_template")).toBe(false);
      const steps = guides.filter((g) => g.stepId).map((g) => g.stepId!);
      expect(steps).toEqual([...steps].sort());
    });

    it("gives one guide as Markdown without its front matter", async () => {
      const guide = (await pm.get("/api/v1/help/guides/05-boq-import").expect(200)).body as HelpGuide;
      expect(guide).toMatchObject({ slug: "05-boq-import", stepId: "05", track: "walkthrough", routes: ["/projects/$projectId/boq", "/projects/$projectId/imports"] });
      expect(guide.markdown.startsWith("## Goal\n")).toBe(true);
      await pm.get("/api/v1/help/guides/no-such-guide").expect(404);
      await pm.get("/api/v1/help/guides/_template").expect(404);
    });

    it("finds a phrase, with the guide, the section and the text around it", async () => {
      const hits = (await engineer.get("/api/v1/help/search").query({ q: "Headers on row 4" }).expect(200)).body as HelpSearchHit[];
      expect(hits[0]).toMatchObject({ slug: "05-boq-import", title: "BOQ Excel import wizard", stepId: "05", section: "Actions" });
      expect(hits[0]!.excerpt).toContain("Headers on row 4");
      expect((await engineer.get("/api/v1/help/search").query({ q: "import" }).expect(200)).body.length).toBeLessThanOrEqual(20);
      await engineer.get("/api/v1/help/search").query({ q: "x" }).expect(400);
      await engineer.get("/api/v1/help/search").query({ q: "x".repeat(101) }).expect(400);
      await engineer.get("/api/v1/help/search").expect(400);
    });

    it("maps a web route to the steps whose ? opens it", async () => {
      const routes = (await engineer.get("/api/v1/help/routes").expect(200)).body as Record<string, string[]>;
      expect(routes["/projects/$projectId/boq"]).toEqual(expect.arrayContaining(["05", "06"]));
      expect(routes["/login"]).toContain("00");
    });
  });

  describe("sample files", () => {
    const root = findRepoRoot()!;

    it("lists the allow-listed samples with the guides that use them", async () => {
      const samples = (await engineer.get("/api/v1/help/samples").expect(200)).body as HelpSample[];
      expect(samples.map((s) => s.name)).toEqual([
        "sample-building-boq.xlsx",
        "sample-building-schedule.xlsx",
        "sample-road-boq.xlsx",
        "sample-road-schedule.xml",
        "tower-block-schedule.xml",
        "tamarind-grove-programme.xml",
        "tamarind-grove-contract-boq.xlsx",
        "neelvana-residency-p6.xer",
        "road-centreline.kml",
      ]);
      const boq = samples.find((s) => s.name === "sample-building-boq.xlsx")!;
      expect(boq.sizeBytes).toBe(fs.statSync(path.join(root, "docs/guides/files/sample-building-boq.xlsx")).size);
      expect(boq.usedBy).toContain("05-boq-import");
      expect(samples.find((s) => s.name === "tamarind-grove-programme.xml")!.usedBy).toEqual(expect.arrayContaining(["18-new-project-from-a-schedule-file", "22-schedule-reimport-and-other-formats"]));
      expect(samples.find((s) => s.name === "tamarind-grove-contract-boq.xlsx")!.usedBy).toContain("20-boq-import-with-pairing");
    });

    it("downloads an allowed file as an attachment", async () => {
      const res = await engineer.get("/api/v1/help/samples/sample-building-boq.xlsx").buffer(true).parse((r, cb) => {
        const chunks: Buffer[] = [];
        r.on("data", (c: Buffer) => chunks.push(c));
        r.on("end", () => cb(null, Buffer.concat(chunks)));
      });
      expect(res.status).toBe(200);
      expect(res.headers["content-disposition"]).toBe('attachment; filename="sample-building-boq.xlsx"');
      expect(Buffer.compare(res.body as Buffer, fs.readFileSync(path.join(root, "docs/guides/files/sample-building-boq.xlsx")))).toBe(0);
      const xml = await engineer.get("/api/v1/help/samples/tower-block-schedule.xml").expect(200);
      expect(xml.headers["content-type"]).toContain("application/xml");
    });

    it("answers 404 to customer files, other names and every path trick", async () => {
      const names = [
        "project.mpp",
        "sample-tower-boq.xls",
        "Customer%20contract%20BOQ.xlsx",
        "README.md",
        "SAMPLE-BUILDING-BOQ.XLSX",
        "..%2Fsamples%2Fsample-building-boq.xlsx",
        "..%2F..%2Fpackage.json",
        "%2e%2e%2f%2e%2e%2fpackage.json",
        "%252e%252e%252fpackage.json",
        "..%5C..%5Cpackage.json",
        "%2Fetc%2Fpasswd",
        encodeURIComponent(path.join(root, "docs/guides/files/sample-building-boq.xlsx")),
        "sample-building-boq.xlsx%00.txt",
      ];
      for (const name of names) expect((await engineer.get(`/api/v1/help/samples/${name}`)).status, name).toBe(404);
      expect((await engineer.get("/api/v1/help/samples/../../package.json")).status).toBe(404);
      expect((await engineer.get("/api/v1/help/samples/../guides/../../../package.json")).status).toBe(404);
    });
  });

  describe("test checklist", () => {
    let stepCount: number;

    beforeAll(async () => {
      stepCount = ((await engineer.get("/api/v1/help/guides").expect(200)).body as HelpGuideSummary[]).filter((g) => g.stepId).length;
    });

    it("starts with every current step not started", async () => {
      const { entries } = (await engineer.get("/api/v1/help/checklist").expect(200)).body as HelpChecklist;
      expect(entries).toHaveLength(stepCount);
      expect(entries[0]).toEqual({ stepId: "00", status: "not_started", note: null, updatedAt: null });
      expect(entries.every((e) => e.status === "not_started")).toBe(true);
    });

    it("saves a step, and needs a note for failed and blocked", async () => {
      const passed = (await engineer.put("/api/v1/help/checklist/05").send({ status: "passed" }).expect(200)).body;
      expect(passed).toMatchObject({ stepId: "05", status: "passed", note: null });
      expect(Date.parse(passed.updatedAt)).not.toBeNaN();

      const noNote = await engineer.put("/api/v1/help/checklist/06").send({ status: "failed" }).expect(400);
      expect(noNote.body.issues).toEqual([{ path: "note", message: "Say what failed or what blocked the step" }]);
      await engineer.put("/api/v1/help/checklist/06").send({ status: "blocked", note: "   " }).expect(400);
      await engineer.put("/api/v1/help/checklist/06").send({ status: "skipped" }).expect(400);
      await engineer.put("/api/v1/help/checklist/06").send({ status: "failed", note: "  Row 12 was imported  " }).expect(200);
      await engineer.put("/api/v1/help/checklist/07").send({ status: "blocked", note: "No schedule file" }).expect(200);
      await engineer.put("/api/v1/help/checklist/07").send({ status: "passed", note: null }).expect(200);

      const { entries } = (await engineer.get("/api/v1/help/checklist").expect(200)).body as HelpChecklist;
      expect(entries.find((e) => e.stepId === "05")).toMatchObject({ status: "passed", note: null });
      expect(entries.find((e) => e.stepId === "06")).toMatchObject({ status: "failed", note: "Row 12 was imported" });
      expect(entries.find((e) => e.stepId === "07")).toMatchObject({ status: "passed", note: null });
      expect(await pool.query(`select count(*)::int as n from help_checklist_entries where tenant_id = $1`, [tenantId]).then((r) => r.rows[0].n)).toBe(3);
    });

    it("answers 404 to a step that does not exist", async () => {
      for (const id of ["02", "99", "abc", "README", "05-boq-import"]) expect((await engineer.put(`/api/v1/help/checklist/${id}`).send({ status: "passed" })).status, id).toBe(404);
    });

    it("keeps each tester's checklist apart, within a company and between companies", async () => {
      expect(((await pm.get("/api/v1/help/checklist").expect(200)).body as HelpChecklist).entries.every((e) => e.status === "not_started")).toBe(true);
      expect(((await otherAdmin.get("/api/v1/help/checklist").expect(200)).body as HelpChecklist).entries.every((e) => e.status === "not_started")).toBe(true);
      await otherAdmin.put("/api/v1/help/checklist/05").send({ status: "failed", note: "Other company" }).expect(200);
      const mine = ((await engineer.get("/api/v1/help/checklist").expect(200)).body as HelpChecklist).entries.find((e) => e.stepId === "05");
      expect(mine).toMatchObject({ status: "passed", note: null });
    });

    it("shows the test lead every tester of their own company, to admins only", async () => {
      const team = (await admin.get("/api/v1/help/checklist/team").expect(200)).body as HelpTeamProgress;
      expect(team.stepIds).toHaveLength(stepCount);
      expect(team.testers.map((t) => [t.name, t.role])).toEqual([
        ["Bala PM", "project_manager"],
        ["Chitra Engineer", "site_engineer"],
        ["help-testers Admin", "admin"],
      ]);
      const chitra = team.testers.find((t) => t.name === "Chitra Engineer")!;
      expect(chitra.counts).toEqual({ not_started: stepCount - 3, passed: 2, failed: 1, blocked: 0 });
      expect(chitra.entries.find((e) => e.stepId === "06")).toMatchObject({ status: "failed", note: "Row 12 was imported" });

      const other = (await otherAdmin.get("/api/v1/help/checklist/team").expect(200)).body as HelpTeamProgress;
      expect(other.testers.map((t) => t.name)).toEqual(["help-others Admin"]);
      expect(other.testers[0]!.counts.failed).toBe(1);

      await pm.get("/api/v1/help/checklist/team").expect(403);
      await engineer.get("/api/v1/help/checklist/team").expect(403);
    });
  });

  describe("without a guides folder", () => {
    let bare: INestApplication;
    let tester: Agent;
    const warnings: string[] = [];

    beforeAll(async () => {
      bare = await createTestApp({ guides: loadGuideLibrary((m) => warnings.push(m), {}, null) });
      tester = await loginByPhone(bare, "+919822300003");
    });

    afterAll(async () => {
      await bare.close();
    });

    it("starts, with a warning, and lists nothing", async () => {
      expect(warnings).toHaveLength(1);
      expect((await tester.get("/api/v1/help/guides").expect(200)).body).toEqual([]);
      expect((await tester.get("/api/v1/help/search").query({ q: "boq" }).expect(200)).body).toEqual([]);
      expect((await tester.get("/api/v1/help/routes").expect(200)).body).toEqual({});
      expect((await tester.get("/api/v1/help/samples").expect(200)).body).toEqual([]);
      expect(((await tester.get("/api/v1/help/checklist").expect(200)).body as HelpChecklist).entries).toEqual([]);
    });

    it("answers 404 to any one guide, sample or step", async () => {
      await tester.get("/api/v1/help/guides/README").expect(404);
      await tester.get("/api/v1/help/guides/05-boq-import").expect(404);
      await tester.get("/api/v1/help/samples/sample-building-boq.xlsx").expect(404);
      await tester.put("/api/v1/help/checklist/05").send({ status: "passed" }).expect(404);
    });
  });
});
