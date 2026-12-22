import { sql } from "drizzle-orm";
import type { DbOrTx } from "../imports/adapter";

/**
 * How a table that points at a party reads in a message: the label key of what the row is, so the company's own
 * words are used. A table not listed reads as "other records".
 */
const PARTY_USES: Record<string, string> = {
  contracts: "contract",
  projects: "project",
  vendor_orders: "vendor_order",
  vendor_proposals: "vendor_proposal",
  expenses: "expense",
  snags: "snag",
};

/**
 * Where a party is used, for a message that refuses to remove it or to put it away: every table with a foreign key to
 * `parties` is read from the database catalogue, so a table added later is covered, and searched within the company.
 * Returns each use once, as a phrase ("a contract", "people who work for it").
 */
export async function partyUses(db: DbOrTx, tenantId: string, partyId: string, label: (key: string, form: "one" | "many") => string): Promise<string[]> {
  const refs = await db.execute(sql`
    select c.conrelid::regclass::text as tbl, a.attname as col,
      exists (select 1 from pg_attribute t where t.attrelid = c.conrelid and t.attname = 'tenant_id' and not t.attisdropped) as has_tenant
    from pg_constraint c join pg_attribute a on a.attrelid = c.conrelid and a.attnum = c.conkey[1]
    where c.contype = 'f' and c.confrelid = 'parties'::regclass
  `);
  const uses = new Set<string>();
  for (const r of refs.rows as { tbl: string; col: string; has_tenant: boolean }[]) {
    // Table and column names come from the catalogue, never from the request; every table that has a tenant is searched within this one.
    const inTenant = r.has_tenant ? sql`and tenant_id = ${tenantId}` : sql``;
    const hit = await db.execute(sql`select 1 from ${sql.raw(r.tbl)} where ${sql.raw(`"${r.col}"`)} = ${partyId} ${inTenant} limit 1`);
    if (!hit.rows.length) continue;
    const table = r.tbl.replace(/"/g, "");
    if (table === "memberships") uses.add("people who work for it");
    else if (PARTY_USES[table]) uses.add(`a ${label(PARTY_USES[table]!, "one").toLowerCase()}`);
    else uses.add("other records");
  }
  return [...uses];
}
