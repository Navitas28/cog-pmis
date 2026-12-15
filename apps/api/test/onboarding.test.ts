import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDb } from "../src/db/client";
import { createTenant, createUser, tenantInput, userInput } from "../src/db/onboarding";

/**
 * The command line that onboards companies and their people (`npm run tenant:create`, `npm run user:create`), run on
 * the test database through the functions the scripts call.
 */
describe("onboarding from the command line", () => {
  const { db, pool } = createDb(process.env.DATABASE_URL);
  const rows = async <T>(text: string, params: unknown[] = []) => (await pool.query(text, params)).rows as T[];
  const user = (extra: string[]) => userInput(["--company", "cli-testers", "--name", "Ravi Kumar", "--email", "Ravi@Cli.test", "--phone", "98111 22201", ...extra], {});
  let tenantId: string;
  let projectId: string;

  beforeAll(async () => {
    const created = await createTenant(
      db,
      tenantInput(["--code", "CLI-Testers", "--name", "CLI Testers", "--admin-name", "Asha Verma", "--admin-email", "asha@cli.test", "--admin-phone", "98111 22200", "--test"], {}),
    );
    tenantId = created.tenantId;
    projectId = (await rows<{ id: string }>(`insert into projects (tenant_id, code, name, vertical) values ($1, 'CLI-1', 'CLI Tower', 'building') returning id`, [tenantId]))[0].id;
  });

  afterAll(async () => {
    await pool.end();
  });

  describe("tenant:create", () => {
    it("marks a company made with --test as a test company, and others not", async () => {
      expect(await rows(`select code, test from tenants where id = $1`, [tenantId])).toEqual([{ code: "cli-testers", test: true }]);
      const customer = await createTenant(db, tenantInput(["--code", "cli-customer", "--name", "CLI Customer", "--admin-name", "Dev Rao", "--admin-email", "dev@cli.test", "--admin-phone", "98111 22300"], {}));
      expect(await rows(`select test from tenants where id = $1`, [customer.tenantId])).toEqual([{ test: false }]);
    });

    it("gives the company its system roles and its admin", async () => {
      expect((await rows<{ key: string }>(`select key from roles where tenant_id = $1 order by key`, [tenantId])).map((r) => r.key)).toEqual(["admin", "project_manager", "site_engineer"]);
      expect(await rows(`select i.phone, m.role from identities i join memberships m on m.identity_id = i.id where m.tenant_id = $1`, [tenantId])).toEqual([{ phone: "+919811122200", role: "admin" }]);
    });

    it("refuses a code that is taken", async () => {
      await expect(createTenant(db, tenantInput(["--code", "cli-testers", "--name", "Again", "--admin-name", "A", "--admin-email", "a@b.test", "--admin-phone", "98111 22299"], {}))).rejects.toThrow(
        'A company with code "cli-testers" already exists',
      );
    });
  });

  describe("user:create", () => {
    it("adds a site engineer to the projects named by code, the way the app adds a person", async () => {
      const added = await createUser(db, user(["--role", "site_engineer", "--project", "CLI-1"]));
      expect(added).toMatchObject({ tenantName: "CLI Testers", test: true, allProjects: false, withPassword: false });
      const [person] = await rows<Record<string, unknown>>(
        `select i.name, i.email, i.phone, i.password_hash, m.role, m.active, p.roles as party_roles from memberships m join identities i on i.id = m.identity_id
         left join parties p on p.id = m.party_id where m.id = $1 and m.tenant_id = $2`,
        [added.membershipId, tenantId],
      );
      expect(person).toEqual({ name: "Ravi Kumar", email: "ravi@cli.test", phone: "+919811122201", password_hash: null, role: "site_engineer", active: true, party_roles: ["own"] });
      expect(await rows(`select project_id from project_members where membership_id = $1 and tenant_id = $2`, [added.membershipId, tenantId])).toEqual([{ project_id: projectId }]);
      expect(await rows(`select actor_id, action, source from audit_log where entity_id = $1 and tenant_id = $2`, [added.membershipId, tenantId])).toEqual([
        { actor_id: null, action: "add_member", source: "system" },
      ]);
    });

    it("gives an admin a password only from ADMIN_PASSWORD, and refuses it for other roles", async () => {
      const args = userInput(["--company", "cli-testers", "--role", "admin", "--name", "Second Admin", "--email", "admin2@cli.test", "--phone", "98111 22202"], { ADMIN_PASSWORD: "cli-pass-1" });
      expect((await createUser(db, args)).withPassword).toBe(true);
      expect(() => userInput(["--company", "x", "--role", "project_manager", "--name", "N", "--email", "n@x.test", "--phone", "98111 22203"], { ADMIN_PASSWORD: "cli-pass-1" })).toThrow(
        "ADMIN_PASSWORD is only for --role admin",
      );
      expect(() => userInput(["--company", "x", "--role", "admin", "--name", "N", "--email", "n@x.test", "--phone", "98111 22203"], { ADMIN_PASSWORD: "short" })).toThrow(
        "ADMIN_PASSWORD must have at least 8 characters",
      );
    });

    it("refuses an unknown company", async () => {
      await expect(createUser(db, userInput(["--company", "no-such-co", "--role", "admin", "--name", "N", "--email", "n@x.test", "--phone", "98111 22204"], {}))).rejects.toThrow(
        '--company: there is no company with code "no-such-co"',
      );
    });

    it("refuses a role the company does not have, naming the ones it has", async () => {
      await expect(createUser(db, userInput(["--company", "cli-testers", "--role", "supervisor", "--name", "N", "--email", "n@x.test", "--phone", "98111 22205"], {}))).rejects.toThrow(
        '--role: "supervisor" is not a role of CLI Testers. Its roles: admin, project_manager, site_engineer',
      );
    });

    it("refuses an email or a phone the company already has", async () => {
      const again = (email: string, phone: string) =>
        createUser(db, userInput(["--company", "cli-testers", "--role", "project_manager", "--name", "Dup", "--email", email, "--phone", phone], {}));
      await expect(again("RAVI@cli.test", "98111 22206")).rejects.toThrow("Ravi Kumar already has this email.");
      await expect(again("other@cli.test", "+91 98111 22201")).rejects.toThrow("Ravi Kumar already has this phone number.");
      expect(await rows(`select count(*)::int as n from identities where home_tenant_id = $1 and name = 'Dup'`, [tenantId])).toEqual([{ n: 0 }]);
    });

    it("refuses a project the company does not have, and projects for a role that sees every project", async () => {
      await expect(createUser(db, user(["--role", "project_manager", "--email", "pm@cli.test", "--phone", "98111 22207", "--project", "NOPE"]))).rejects.toThrow(
        '--project: CLI Testers has no project "NOPE". Its projects: CLI-1',
      );
      await expect(createUser(db, userInput(["--company", "cli-testers", "--role", "admin", "--name", "N", "--email", "n2@cli.test", "--phone", "98111 22208", "--project", "CLI-1"], {}))).rejects.toThrow(
        "--project: the admin role sees every project, so it needs no --project",
      );
    });

    it("checks name, email and phone with the rules of the app", () => {
      expect(() => userInput(["--company", "c", "--role", "admin", "--name", "N", "--email", "not-an-email", "--phone", "98111 22209"], {})).toThrow("--email: This is not an email address");
      expect(() => userInput(["--company", "c", "--role", "admin", "--name", "N", "--email", "n@x.test", "--phone", "12345"], {})).toThrow("--phone: This is not a phone number");
      expect(() => userInput(["--company", "c", "--role", "admin"], {})).toThrow("Usage: npm run user:create");
    });
  });

  describe("a phone another company has", () => {
    it("is refused by tenant:create, naming the person and their company", async () => {
      const args = tenantInput(["--code", "cli-phone-copy", "--name", "Copy Co", "--admin-name", "Copy", "--admin-email", "copy@cli.test", "--admin-phone", "+91 98111 22200"], {});
      await expect(createTenant(db, args)).rejects.toThrow('--admin-phone: +919811122200 already belongs to Asha Verma in company "CLI Testers" (cli-testers).');
      await expect(createTenant(db, args)).rejects.toThrow("Sign-in by phone would then ask that person to choose a company");
      expect(await rows(`select count(*)::int as n from tenants where code = 'cli-phone-copy'`)).toEqual([{ n: 0 }]);
    });

    it("is refused by user:create, whatever the role, and nothing is written", async () => {
      for (const role of ["admin", "site_engineer"]) {
        const args = userInput(["--company", "cli-customer", "--role", role, "--name", "Copy", "--email", `copy-${role}@cli.test`, "--phone", "98111 22200"], {});
        await expect(createUser(db, args)).rejects.toThrow('--phone: +919811122200 already belongs to Asha Verma in company "CLI Testers" (cli-testers).');
      }
      expect(await rows(`select count(*)::int as n from identities where phone = '+919811122200'`)).toEqual([{ n: 1 }]);
    });

    it("leaves the per-company message for a phone the same company has", async () => {
      const args = userInput(["--company", "cli-testers", "--role", "site_engineer", "--name", "Copy", "--email", "copy-same@cli.test", "--phone", "98111 22200"], {});
      await expect(createUser(db, args)).rejects.toThrow("Asha Verma already has this phone number.");
    });
  });
});
