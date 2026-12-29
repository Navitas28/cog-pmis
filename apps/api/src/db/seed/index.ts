/**
 * Demo seed: one contractor tenant with a building and a road project, plus a second tenant to prove isolation.
 * All names are fictional. Run with `npm run db:reset` for a clean database.
 */
import bcrypt from "bcryptjs";
import { sql } from "drizzle-orm";
import { connectDb } from "../client";
import * as s from "../schema";
import { childPath, newId } from "../../common/tree";
import { systemRoleRows } from "../../roles/access";
import { BUILDING_REVIEWS, seedBuilding } from "./building";
import { seedPeriods } from "./history";
import { seedBilling } from "./billing";
import { seedProcurement } from "./procurement";
import { seedCollaboration } from "./collaboration";
import { ROAD_REVIEWS, seedRangeCorrection, seedRoad } from "./road";
import { seedSnags } from "./snags";
import { seedDesign } from "./design";
import { type SeededFile, seedStatutory, storeStatutoryFiles } from "./statutory";
import { DEMO_PASSWORD, DEMO_USERS } from "./users";
import { seedDirectorApproval, seedVariations } from "./variations";

async function main() {
  const { db, pool } = await connectDb();
  const existing = await db.execute(sql`select count(*)::int as n from tenants`);
  if (Number(existing.rows[0]?.n) > 0) {
    console.log("Database already has data. Run `npm run db:reset` to start fresh.");
    await pool.end();
    return;
  }

  const passwordHash = await bcrypt.hash(DEMO_PASSWORD, 10);

  const statutoryFiles: SeededFile[] = [];
  await db.transaction(async (tx) => {
    // Main tenant: a contractor.
    const tenantId = newId();
    await tx.insert(s.tenants).values({ id: tenantId, code: "navkar", name: "Navkar Infra Builders", demo: true });
    await tx.insert(s.roles).values(systemRoleRows(tenantId));
    // A custom role (ADR 0019): plans and follows work, never sees money.
    await tx.insert(s.roles).values({
      tenantId,
      key: "planning_engineer",
      name: "Planning engineer",
      description: "Plans the schedule and follows progress. Sees quantities and dates, no rates or amounts.",
      allProjects: false,
      permissions: {
        projects: ["view"],
        locations: ["view"],
        boq: ["view", "export"],
        variations: ["view"],
        schedule: ["view", "create", "edit"],
        progress: ["view"],
        statutory: ["view"],
        observations: ["view"],
        measurements: ["view"],
        snags: ["view"],
        design: ["view"],
        periods: ["view", "export"],
        tasks: ["view"],
        settings: ["view"],
      },
      fields: [],
    });

    const own = newId();
    const customerB = newId();
    const customerR = newId();
    await tx.insert(s.parties).values([
      { id: own, tenantId, name: "Navkar Infra Builders", roles: ["own"] },
      { id: customerB, tenantId, name: "Skyline Developers Pvt Ltd", roles: ["customer"] },
      { id: customerR, tenantId, name: "Deccan Expressways Pvt Ltd", roles: ["customer"] },
      { id: newId(), tenantId, name: "Shree Ready Mix Concrete", roles: ["vendor"] },
      { id: newId(), tenantId, name: "Kaveri Earthmovers", roles: ["subcontractor"] },
    ]);

    const membershipIds: Record<string, string> = {};
    const identityIds: Record<string, string> = {};
    for (const u of DEMO_USERS.filter((x) => x.tenant === "navkar")) {
      const identityId = newId();
      const membershipId = newId();
      // Only admins have a password (ADR 0016).
      await tx.insert(s.identities).values({
        id: identityId,
        homeTenantId: tenantId,
        email: u.email,
        phone: u.phone,
        name: u.name,
        passwordHash: u.role === "admin" ? passwordHash : null,
      });
      await tx.insert(s.memberships).values({ id: membershipId, tenantId, identityId, partyId: own, role: u.role });
      membershipIds[u.key ?? u.role] = membershipId;
      identityIds[u.key ?? u.role] = identityId;
    }

    // Portfolio groups: Karnataka > Bangalore > Whitefield, Karnataka > Mysuru.
    const groups: Record<string, string> = {};
    const addGroup = async (name: string, parent?: string) => {
      const id = newId();
      const parentPath = parent ? (await tx.select({ p: s.portfolioGroups.path }).from(s.portfolioGroups).where(sql`id = ${parent}`))[0]!.p : null;
      await tx.insert(s.portfolioGroups).values({ id, tenantId, parentId: parent ?? null, name, path: childPath(parentPath, id) });
      groups[name] = id;
      return id;
    };
    const ka = await addGroup("Karnataka");
    const blr = await addGroup("Bangalore", ka);
    await addGroup("Whitefield", blr);
    await addGroup("Mysuru", ka);

    const members = [membershipIds.project_manager!, membershipIds.site_engineer!];
    const buildingCtx = { tenantId, customerId: customerB, groupId: groups.Whitefield!, members, extraMembers: [membershipIds.qs!, membershipIds.planner!], actorId: identityIds.site_engineer! };
    const buildingId = await seedBuilding(tx, buildingCtx);
    await seedVariations(tx, { tenantId, projectCode: "WFR-01", qs: identityIds.qs!, pm: identityIds.project_manager! });
    const roadCtx = { tenantId, customerId: customerR, groupId: groups.Mysuru!, members, extraMembers: [membershipIds.qs!, membershipIds.planner!], actorId: identityIds.site_engineer! };
    const roadId = await seedRoad(tx, roadCtx);
    await seedDirectorApproval(tx, { tenantId, projectCode: "SH17-W", qs: identityIds.qs!, pm: identityIds.project_manager!, director: identityIds.admin! });
    // Measurement book, bills and receipts (backlog C3): the quantity surveyor prepares bills, the project manager approves.
    const billing = { tenantId, site: identityIds.site_engineer!, qs: identityIds.qs!, pm: identityIds.project_manager! };
    await seedBilling(tx, { ...billing, projectCode: "WFR-01", shortReason: { key: "not_jointly_measured", comment: "Customer's engineer was not on site for the joint measurement" }, correctionItemCode: "2.4" });
    await seedBilling(tx, { ...billing, projectCode: "SH17-W", shortReason: { key: "quality_rework", comment: "Camber correction needed on part of the stretch" }, correctionItemCode: "1.1" });
    // Order stage and client billing (ADR 0032): after the bills they invoice.
    await seedProcurement(tx, { tenantId, projectCode: "WFR-01", pm: identityIds.project_manager!, qs: identityIds.qs!, site: identityIds.site_engineer! });
    // Period history last, so the closed period's snapshot freezes measured quantities from the measurement book (C7).
    await seedPeriods(tx, buildingCtx, buildingId, BUILDING_REVIEWS);
    await seedPeriods(tx, roadCtx, roadId, ROAD_REVIEWS);
    await seedCollaboration(tx, { tenantId, projectCode: "WFR-01", pm: identityIds.project_manager!, site: identityIds.site_engineer! });
    await seedRangeCorrection(tx, roadCtx, roadId);
    await seedSnags(tx, { tenantId, raisedBy: identityIds.site_engineer!, checker: identityIds.project_manager! });
    // Statutory approvals (ADR 0046): the site engineer uploads, the project manager verifies.
    const people = { uploader: identityIds.site_engineer!, reviewer: identityIds.project_manager! };
    statutoryFiles.push(...(await seedStatutory(tx, { tenantId, projectId: buildingId, vertical: "building", ...people })));
    statutoryFiles.push(...(await seedStatutory(tx, { tenantId, projectId: roadId, vertical: "road", ...people })));
    await seedDesign(tx, { tenantId, createdBy: identityIds.project_manager!, qs: identityIds.qs! });

    // Second tenant, to prove tenant isolation.
    const otherTenant = newId();
    await tx.insert(s.tenants).values({ id: otherTenant, code: "otherco", name: "Other Construction Co" });
    await tx.insert(s.roles).values(systemRoleRows(otherTenant));
    for (const u of DEMO_USERS.filter((x) => x.tenant === "otherco")) {
      const otherIdentity = newId();
      await tx.insert(s.identities).values({ id: otherIdentity, homeTenantId: otherTenant, email: u.email, phone: u.phone, name: u.name, passwordHash });
      await tx.insert(s.memberships).values({ tenantId: otherTenant, identityId: otherIdentity, role: u.role });
    }
    await tx.insert(s.projects).values({ tenantId: otherTenant, code: "OC-01", name: "Other Co Warehouse", vertical: "building" });
  });
  await storeStatutoryFiles(statutoryFiles);

  await pool.end();
  console.log(
    `Seeded. Sign in with a demo phone number (${DEMO_USERS.filter((u) => u.tenant === "navkar")
      .map((u) => `${u.phone} ${u.email}`)
      .join(", ")}); the code shows on the login screen. Admins can also use their email and password ${DEMO_PASSWORD}.`,
  );
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
