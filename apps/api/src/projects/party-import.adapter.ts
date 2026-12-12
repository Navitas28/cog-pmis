import { Injectable } from "@nestjs/common";
import { and, eq, inArray, sql } from "drizzle-orm";
import { newId } from "../common/tree";
import { uuidArray } from "../imports/sql";
import { parties } from "../db/schema";
import { type BatchRecords, type DbOrTx, type ExistingRecord, type ImportAdapter, type ImportScope, type PlannedRow, RegisterImportAdapter, type Tx } from "../imports/adapter";

/** Party fields an import writes, by definition key (the same names as the table's columns). */
/** Only the definition's columns of a row's values, with empty roles as an empty list. */
function columns(values: Record<string, unknown>): { name?: string; roles?: string[]; taxId?: string | null } {
  const out: { name?: string; roles?: string[]; taxId?: string | null } = {};
  if ("name" in values) out.name = String(values.name);
  if ("roles" in values) out.roles = Array.isArray(values.roles) ? values.roles.map(String) : [];
  if ("taxId" in values) out.taxId = values.taxId === null || values.taxId === undefined ? null : String(values.taxId);
  return out;
}

/** Imports parties (domain model 6): tenant records matched by name (ADR 0021). */
@Injectable()
@RegisterImportAdapter()
export class PartyImportAdapter implements ImportAdapter {
  readonly entity = "party" as const;

  async load(scope: ImportScope, db: DbOrTx): Promise<ExistingRecord[]> {
    const rows = await db.select({ id: parties.id, name: parties.name, roles: parties.roles, taxId: parties.taxId }).from(parties).where(eq(parties.tenantId, scope.ctx.tenantId));
    return rows.map(({ id, ...values }) => ({ id, values }));
  }

  async apply(scope: ImportScope, tx: Tx, rows: PlannedRow[]): Promise<void> {
    const creates = rows.filter((r) => r.action === "create");
    for (const r of creates) r.recordId = newId();
    for (let i = 0; i < creates.length; i += 500) {
      await tx.insert(parties).values(
        creates.slice(i, i + 500).map((r) => ({ ...columns(r.values), id: r.recordId!, tenantId: scope.ctx.tenantId, name: String(r.values.name) })),
      );
    }
    for (const r of rows.filter((x) => x.action === "update")) {
      await tx.update(parties).set(columns(r.values)).where(and(eq(parties.id, r.recordId!), eq(parties.tenantId, scope.ctx.tenantId)));
    }
  }

  /** A created party is used once a member, a project's customer or a contract names it. */
  async usage(scope: ImportScope, tx: Tx, records: BatchRecords): Promise<string | null> {
    if (!records.created.length) return null;
    const res = await tx.execute(sql`
      select p.name,
        exists (select 1 from memberships m where m.party_id = p.id and m.tenant_id = p.tenant_id) as member,
        exists (select 1 from projects pr where pr.customer_party_id = p.id and pr.tenant_id = p.tenant_id) as customer,
        exists (select 1 from contracts c where c.party_id = p.id and c.tenant_id = p.tenant_id) as contract
      from parties p
      where p.tenant_id = ${scope.ctx.tenantId} and p.id = any(${uuidArray(records.created)})
    `);
    const party = scope.label("party", "one");
    for (const r of res.rows as { name: string; member: boolean; customer: boolean; contract: boolean }[]) {
      if (r.customer) return `${party} ${r.name} is the customer of a ${scope.label("project", "one").toLowerCase()}.`;
      if (r.contract) return `${party} ${r.name} is named on a contract.`;
      if (r.member) return `${party} ${r.name} has people who work for it.`;
    }
    return null;
  }

  async revert(scope: ImportScope, tx: Tx, records: BatchRecords): Promise<void> {
    if (records.created.length) await tx.delete(parties).where(and(eq(parties.tenantId, scope.ctx.tenantId), inArray(parties.id, records.created)));
    for (const u of records.updated) {
      await tx.update(parties).set(columns(u.before)).where(and(eq(parties.id, u.id), eq(parties.tenantId, scope.ctx.tenantId)));
    }
  }
}
