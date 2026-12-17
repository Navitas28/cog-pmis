/**
 * The rich sample company of the help videos: Tarangini Buildtech with two projects in full swing, as the demo seed
 * builds them, under invented names (sample-people.ts). Videos that show a working company (the Portfolio, a project's
 * Overview, bills, approvals, cash flow) start from it; see `createRichCompany` in sample-company.ts.
 *
 * Run by sample-company.ts with tsx and DATABASE_URL set to the video stack's database, after `createCompany` has made
 * the company with its director and project manager. It adds a site engineer and a quantity surveyor, the customers
 * and suppliers, then a building project and a road project with the seed's own builders (apps/api/src/db/seed):
 * locations, BOQ, schedule with a frozen baseline, months of progress, observations from the camera AI, variations,
 * approvals waiting, measurements, running bills and receipts, a closed and an open monthly period, comments and tasks.
 * Dates follow today, as in the seed. The seed's names in texts are renamed (RENAMES), and the build fails when a
 * word of the demo company is left anywhere in the company's rows (FORBIDDEN).
 *
 * Nothing here changes the seed or the end-to-end tests.
 */
import { and, eq, sql, type SQL } from "drizzle-orm";
import { childPath, newId } from "../../apps/api/src/common/tree";
import { connectDb } from "../../apps/api/src/db/client";
import * as s from "../../apps/api/src/db/schema";
import { BUILDING_REVIEWS, seedBuilding } from "../../apps/api/src/db/seed/building";
import { seedBilling } from "../../apps/api/src/db/seed/billing";
import { seedCollaboration } from "../../apps/api/src/db/seed/collaboration";
import type { SeedCtx, Tx } from "../../apps/api/src/db/seed/helpers";
import { seedPeriods } from "../../apps/api/src/db/seed/history";
import { ROAD_REVIEWS, seedRangeCorrection, seedRoad } from "../../apps/api/src/db/seed/road";
import { seedDirectorApproval, seedVariations } from "../../apps/api/src/db/seed/variations";
import { insertMember } from "../../apps/api/src/roles/members";
import { COMPANY, FORBIDDEN, PEOPLE, type Person, RENAMES, RICH } from "./sample-people";

/** The seed's project codes, which its builders look projects up by until the names are changed. */
const SEED_CODES = { building: "WFR-01", road: "SH17-W" };

const escapeRegex = (t: string) => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** A whole-word pattern, in PostgreSQL's regular expressions (\m and \M are the word's start and end). */
const word = (t: string) => `\\m${escapeRegex(t)}\\M`;

/** Text and JSON columns of every table that holds a company's rows, with the column that names the company. */
async function companyColumns(tx: Tx) {
  const rows = (
    await tx.execute(sql`
      select c.table_name as "table", c.column_name as "column", c.data_type as "type",
             (select k.column_name from information_schema.columns k
               where k.table_schema = 'public' and k.table_name = c.table_name and k.column_name in ('tenant_id', 'home_tenant_id')
               order by k.column_name desc limit 1) as "owner"
      from information_schema.columns c
      join information_schema.tables t on t.table_schema = c.table_schema and t.table_name = c.table_name and t.table_type = 'BASE TABLE'
      where c.table_schema = 'public' and c.data_type in ('text', 'character varying', 'jsonb') and c.is_generated = 'NEVER'
      order by c.table_name, c.ordinal_position
    `)
  ).rows as { table: string; column: string; type: string; owner: string | null }[];
  const tables = new Map<string, { owner: string; columns: { name: string; json: boolean }[] }>();
  for (const r of rows) {
    if (!r.owner || r.column === r.owner) continue;
    const t = tables.get(r.table) ?? { owner: r.owner, columns: [] };
    t.columns.push({ name: r.column, json: r.type === "jsonb" });
    tables.set(r.table, t);
  }
  return tables;
}

const id = (name: string) => sql.raw(`"${name.replace(/"/g, '""')}"`);
const asText = (c: { name: string; json: boolean }) => (c.json ? sql`${id(c.name)}::text` : id(c.name));

/** Replaces the seed's names with the sample company's, as whole words, in every text of the company's rows. */
async function rename(tx: Tx, tenantId: string) {
  const any = RENAMES.map(([from]) => word(from)).join("|");
  for (const [table, t] of await companyColumns(tx)) {
    const sets = t.columns.map((c) => {
      let expr: SQL = asText(c);
      for (const [from, to] of RENAMES) expr = sql`regexp_replace(${expr}, ${word(from)}, ${to}, 'g')`;
      return sql`${id(c.name)} = ${c.json ? sql`(${expr})::jsonb` : expr}`;
    });
    const matches = sql.join(
      t.columns.map((c) => sql`${asText(c)} ~ ${any}`),
      sql` or `,
    );
    await tx.execute(sql`update ${id(table)} set ${sql.join(sets, sql`, `)} where ${id(t.owner)} = ${tenantId} and (${matches})`);
  }
}

/** Fails when a word of the demo company is left in any of the company's rows. */
async function assertNoDemoWords(tx: Tx, tenantId: string) {
  const pattern = FORBIDDEN.map((f) => (f.includes("\\") ? f : word(f))).join("|");
  const found: string[] = [];
  for (const [table, t] of await companyColumns(tx)) {
    for (const c of t.columns) {
      const hit = (await tx.execute(sql`select substring(${asText(c)} from ${pattern}) as w, ${asText(c)} as v from ${id(table)} where ${id(t.owner)} = ${tenantId} and ${asText(c)} ~ ${pattern} limit 1`))
        .rows[0] as { w: string; v: string } | undefined;
      if (hit) found.push(`${table}.${c.name}: "${hit.w}" in "${hit.v.slice(0, 120)}"`);
    }
  }
  if (found.length) throw new Error(`The sample company still has names of the demo company:\n  ${found.join("\n  ")}`);
}

async function main() {
  const { db, pool } = await connectDb();
  try {
    await db.transaction(async (tx) => {
      const [tenant] = await tx.select({ id: s.tenants.id }).from(s.tenants).where(eq(s.tenants.code, COMPANY.code));
      if (!tenant) throw new Error(`No company ${COMPANY.code}: createCompany() makes it first`);
      const tenantId = tenant.id;
      if ((await tx.select({ id: s.projects.id }).from(s.projects).where(eq(s.projects.tenantId, tenantId))).length) {
        throw new Error(`${COMPANY.name} already has projects: the rich sample company is built once, on a fresh stack`);
      }

      // People: the director and the project manager exist; the site engineer and the quantity surveyor join now.
      const memberOf = async (p: Person) => {
        const [m] = await tx
          .select({ membershipId: s.memberships.id, identityId: s.identities.id })
          .from(s.identities)
          .innerJoin(s.memberships, and(eq(s.memberships.identityId, s.identities.id), eq(s.memberships.tenantId, tenantId)))
          .where(and(eq(s.identities.homeTenantId, tenantId), eq(s.identities.email, p.email)));
        if (!m) throw new Error(`${p.name} is not in ${COMPANY.name}`);
        return m;
      };
      for (const p of [PEOPLE.siteEngineer, PEOPLE.qs]) {
        await insertMember(tx, tenantId, { name: p.name, email: p.email, phone: p.phone, role: p.role, projectIds: [], passwordHash: null }, { actorId: null, source: "system" });
      }
      const director = await memberOf(PEOPLE.director);
      const pm = await memberOf(PEOPLE.projectManager);
      const site = await memberOf(PEOPLE.siteEngineer);
      const qs = await memberOf(PEOPLE.qs);

      // Customers and suppliers.
      const customerB = newId();
      const customerR = newId();
      await tx.insert(s.parties).values([
        { id: customerB, tenantId, name: RICH.building.customer, roles: ["customer"] },
        { id: customerR, tenantId, name: RICH.road.customer, roles: ["customer"] },
        { id: newId(), tenantId, name: RICH.vendor, roles: ["vendor"] },
        { id: newId(), tenantId, name: RICH.subcontractor, roles: ["subcontractor"] },
      ]);

      // Portfolio groups: the region, then a city for each project.
      const group = async (name: string, parent?: { id: string; path: string }) => {
        const gid = newId();
        const path = childPath(parent?.path ?? null, gid);
        await tx.insert(s.portfolioGroups).values({ id: gid, tenantId, parentId: parent?.id ?? null, name, path });
        return { id: gid, path };
      };
      const region = await group(RICH.groups.region);
      const buildingCity = await group(RICH.groups.buildingCity, region);
      const roadCity = await group(RICH.groups.roadCity, region);

      // The projects, in the seed's order: variations and billing find them by the seed's codes.
      const members = [pm.membershipId, site.membershipId];
      const common = { tenantId, members, extraMembers: [qs.membershipId], actorId: site.identityId };
      const buildingCtx: SeedCtx = { ...common, customerId: customerB, groupId: buildingCity.id };
      const roadCtx: SeedCtx = { ...common, customerId: customerR, groupId: roadCity.id };
      const buildingId = await seedBuilding(tx, buildingCtx);
      await seedVariations(tx, { tenantId, projectCode: SEED_CODES.building, qs: qs.identityId, pm: pm.identityId });
      const roadId = await seedRoad(tx, roadCtx);
      await seedDirectorApproval(tx, { tenantId, projectCode: SEED_CODES.road, qs: qs.identityId, pm: pm.identityId, director: director.identityId });
      const billing = { tenantId, site: site.identityId, qs: qs.identityId, pm: pm.identityId };
      await seedBilling(tx, { ...billing, projectCode: SEED_CODES.building, shortReason: { key: "not_jointly_measured", comment: "Customer's engineer was not on site for the joint measurement" }, correctionItemCode: "2.4" });
      await seedBilling(tx, { ...billing, projectCode: SEED_CODES.road, shortReason: { key: "quality_rework", comment: "Camber correction needed on part of the stretch" }, correctionItemCode: "1.1" });

      // Names first, then the period history, whose closed month freezes its figures (and their names) for good.
      await rename(tx, tenantId);
      await seedPeriods(tx, buildingCtx, buildingId, BUILDING_REVIEWS);
      await seedPeriods(tx, roadCtx, roadId, ROAD_REVIEWS);
      await seedCollaboration(tx, { tenantId, projectCode: RICH.building.code, pm: pm.identityId, site: site.identityId });
      await seedRangeCorrection(tx, roadCtx, roadId);
      await rename(tx, tenantId);
      await assertNoDemoWords(tx, tenantId);
    });
    console.log(`${COMPANY.name}: ${RICH.building.name} and ${RICH.road.name} built.`);
  } finally {
    await pool.end();
  }
}

main().catch((e: unknown) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
