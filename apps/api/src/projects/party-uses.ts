import { sql } from "drizzle-orm";
import type { DbOrTx } from "../imports/adapter";
import { uuidArray } from "../imports/sql";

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
 * Where parties are used, for a message that refuses to remove them or to put them away: every table with a foreign
 * key to `parties` is read from the database catalogue, so a table added later is covered, and searched within the
 * company. One query per table for all the ids, so a big revert does not grow the number of queries with the file.
 * Returns, for each party that is used, its uses once each as a noun without an article ("contract", "people who work
 * for it"), so a renamed label reads right.
 */
export async function partyUses(db: DbOrTx, tenantId: string, partyIds: readonly string[], label: (key: string, form: "one" | "many") => string): Promise<Map<string, string[]>> {
  const uses = new Map<string, Set<string>>();
  if (!partyIds.length) return new Map();
  const refs = await db.execute(sql`
    select c.conrelid::regclass::text as tbl, a.attname as col,
      exists (select 1 from pg_attribute t where t.attrelid = c.conrelid and t.attname = 'tenant_id' and not t.attisdropped) as has_tenant
    from pg_constraint c join pg_attribute a on a.attrelid = c.conrelid and a.attnum = c.conkey[1]
    where c.contype = 'f' and c.confrelid = 'parties'::regclass
  `);
  for (const r of refs.rows as { tbl: string; col: string; has_tenant: boolean }[]) {
    // Table and column names come from the catalogue, never from the request; every table that has a tenant is searched within this one.
    const inTenant = r.has_tenant ? sql`and tenant_id = ${tenantId}` : sql``;
    const col = sql.raw(`"${r.col}"`);
    const hit = await db.execute(sql`select distinct ${col} as party_id from ${sql.raw(r.tbl)} where ${col} = any(${uuidArray(partyIds)}) ${inTenant}`);
    const table = r.tbl.replace(/"/g, "");
    const phrase = table === "memberships" ? "people who work for it" : PARTY_USES[table] ? label(PARTY_USES[table]!, "one").toLowerCase() : "other records";
    for (const h of hit.rows as { party_id: string }[]) {
      if (!uses.has(h.party_id)) uses.set(h.party_id, new Set());
      uses.get(h.party_id)!.add(phrase);
    }
  }
  return new Map([...uses].map(([id, set]) => [id, [...set]]));
}
