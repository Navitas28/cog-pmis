import { Injectable } from "@nestjs/common";
import { GSTIN_CHECK_PROBLEM, isValidGstin, looksLikeGstin, normalizeGstin } from "@pmis/shared";
import { and, eq, inArray, sql } from "drizzle-orm";
import { newId } from "../common/tree";
import type { GstDetails } from "../gst/gst-details";
import { GstLookupClient, GstLookupError } from "../gst/gst-lookup.client";
import { uuidArray } from "../imports/sql";
import { parties } from "../db/schema";
import { type BatchRecords, type DbOrTx, type ExistingRecord, type ImportAdapter, type ImportScope, type PlannedRow, RegisterImportAdapter, type Tx } from "../imports/adapter";
import type { ValidatedRow } from "../imports/engine";

/** The text columns a GST lookup fills, by the field of the party that takes each. */
const GST_FIELDS = [
  ["legalName", "legalName"],
  ["tradeName", "tradeName"],
  ["address", "address"],
  ["state", "state"],
  ["gstStatus", "status"],
] as const satisfies readonly (readonly [string, keyof GstDetails])[];

type Columns = { name?: string; roles?: string[]; taxId?: string | null; legalName?: string | null; tradeName?: string | null; address?: string | null; state?: string | null; gstStatus?: string | null; gstProblem?: string | null };

/** Only the definition's columns of a row's values, with empty roles as an empty list. */
function columns(values: Record<string, unknown>): Columns {
  const out: Columns = {};
  if ("name" in values) out.name = String(values.name);
  if ("roles" in values) out.roles = Array.isArray(values.roles) ? values.roles.map(String) : [];
  for (const key of ["taxId", "gstProblem", ...GST_FIELDS.map(([f]) => f)] as const) {
    if (key in values) out[key] = values[key] === null || values[key] === undefined ? null : String(values[key]);
  }
  return out;
}

const blank = (v: unknown) => v === null || v === undefined || (typeof v === "string" && !v.trim());
/** Most lookups one import makes; the rest keep what the sheet gives and say so. */
const MAX_LOOKUPS = 200;
const PARALLEL_LOOKUPS = 4;

/** Imports parties (domain model 6): tenant records matched by name (ADR 0021). */
@Injectable()
@RegisterImportAdapter()
export class PartyImportAdapter implements ImportAdapter {
  readonly entity = "party" as const;

  constructor(private readonly gst: GstLookupClient) {}

  async load(scope: ImportScope, db: DbOrTx): Promise<ExistingRecord[]> {
    const rows = await db
      .select({ id: parties.id, name: parties.name, roles: parties.roles, taxId: parties.taxId, legalName: parties.legalName, tradeName: parties.tradeName, address: parties.address, state: parties.state, gstStatus: parties.gstStatus, gstProblem: parties.gstProblem })
      .from(parties).where(eq(parties.tenantId, scope.ctx.tenantId));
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

  /**
   * Fills the GST details of rows that carry a GSTIN (ADR 0035). A GSTIN is stored as upper case without spaces. One
   * lookup per distinct GSTIN fills the fields the sheet leaves blank; what the sheet gives is kept. A value that is
   * not a GSTIN, a GSTIN that fails its check, a failed lookup or a registration that is not active is a warning on
   * its row, never an error: the row imports with what the sheet gave. Runs in the dry run and again in the commit.
   *
   * A stored GST problem changes only on what the lookup says: it is set when the provider has no registration for
   * the GSTIN or the registration is not active, and cleared when the lookup passes or the GSTIN changes. A lookup
   * that fails for another reason (no key, a timeout, a used-up plan) leaves it as it was. The problems that the
   * number alone shows (not a GSTIN, a wrong check digit) are never stored; the list works them out.
   * When a party's GSTIN changes, what was saved from the old one is emptied first, so it cannot outlive its number.
   */
  async prepare(_scope: ImportScope, rows: (ValidatedRow & { row: Record<string, unknown> })[], existing: ExistingRecord[]): Promise<string[]> {
    const warn = (r: ValidatedRow, message: string) => r.issues.push({ field: "taxId", column: null, message, level: "warning" });
    const saved = new Map(existing.map((e) => [String(e.values.name).trim().toLowerCase(), e]));
    const valid: (ValidatedRow & { row: Record<string, unknown> })[] = [];
    for (const r of rows) {
      // A file with no GSTIN column says nothing about it: the party keeps its details and its problem.
      if (!("taxId" in r.row)) continue;
      const typed = typeof r.row.taxId === "string" ? r.row.taxId.trim() : "";
      if (typed && looksLikeGstin(typed)) r.row.taxId = normalizeGstin(typed);
      const before = saved.get(String(r.row.name).trim().toLowerCase())?.values.taxId;
      const changed = !!saved.has(String(r.row.name).trim().toLowerCase()) && normalizeGstin(String(before ?? "")) !== normalizeGstin(typed);
      if (changed) for (const [field] of GST_FIELDS) if (blank(r.row[field])) r.row[field] = null;
      if (changed || !typed || !isValidGstin(typed)) r.row.gstProblem = null;
      if (!typed) continue;
      if (!looksLikeGstin(typed)) warn(r, `"${typed.slice(0, 30)}" is not a GSTIN, so no details were fetched. Only a 15-character GSTIN is accepted.`);
      else if (!isValidGstin(typed)) warn(r, `${GSTIN_CHECK_PROBLEM} No details were fetched.`);
      else valid.push(r);
    }
    if (!valid.length) return [];
    if (!this.gst.configured) return [`${valid.length === 1 ? "1 row has" : `${valid.length} rows have`} a GSTIN, but the GST lookup is not set up, so their details were not filled in.`];

    const found = new Map<string, GstDetails | GstLookupError>();
    const todo = [...new Set(valid.map((r) => String(r.row.taxId)))];
    const warnings: string[] = [];
    if (todo.length > MAX_LOOKUPS) warnings.push(`Details were fetched for the first ${MAX_LOOKUPS} GSTINs only; import the rest in another file.`);
    const queue = todo.slice(0, MAX_LOOKUPS);
    await Promise.all(
      Array.from({ length: Math.min(PARALLEL_LOOKUPS, queue.length) }, async () => {
        for (let g = queue.shift(); g !== undefined; g = queue.shift()) {
          try {
            found.set(g, await this.gst.lookup(g));
          } catch (e) {
            found.set(g, e instanceof GstLookupError ? e : new GstLookupError("The GST lookup failed.", true));
          }
        }
      }),
    );
    for (const r of valid) {
      const hit = found.get(String(r.row.taxId));
      if (hit === undefined) warn(r, "Details were not fetched for this GSTIN: too many in one file.");
      else if (hit instanceof GstLookupError) {
        warn(r, `Details were not fetched: ${hit.message}`);
        // Only what the provider says about this GSTIN is kept; a refused key or a lookup that did not answer says nothing about it.
        if (hit.aboutGstin) r.row.gstProblem = hit.message;
      } else {
        for (const [field, key] of GST_FIELDS) if (blank(r.row[field]) && hit[key]) r.row[field] = hit[key];
        if (hit.status && !/^active$/i.test(hit.status)) {
          r.row.gstProblem = `The GST registration is ${hit.status.toLowerCase()}, not active.`;
          warn(r, `This GSTIN is ${hit.status.toLowerCase()}, not active.`);
        } else r.row.gstProblem = null;
      }
    }
    return warnings;
  }

  /** One party per GSTIN: a row whose GSTIN already belongs to another party, or to an earlier row, is refused. */
  check(scope: ImportScope, rows: PlannedRow[], existing: ExistingRecord[]): void {
    // A party's id, or `row:<n>` for a row of the file that would create one.
    const owner = new Map<string, { id: string; name: string }>();
    for (const e of existing) if (typeof e.values.taxId === "string" && looksLikeGstin(e.values.taxId)) owner.set(normalizeGstin(e.values.taxId), { id: e.id, name: String(e.values.name) });
    for (const r of rows) {
      if (r.action !== "create" && r.action !== "update" && r.action !== "skip") continue;
      const g = typeof r.row.taxId === "string" && looksLikeGstin(r.row.taxId) ? normalizeGstin(r.row.taxId) : null;
      if (!g) continue;
      const me = r.recordId ?? `row:${r.rowNumber}`;
      const held = owner.get(g);
      if (held && held.id !== me) {
        r.issues.push({ field: "taxId", column: null, message: `GSTIN ${g} already belongs to ${scope.label("party", "one").toLowerCase()} ${held.name}.` });
      } else if (!held) {
        owner.set(g, { id: me, name: String(r.row.name) });
      }
    }
  }

  /** A created party is used once a member, a project's customer or a contract names it; an updated one cannot get back a GSTIN another party holds. */
  async usage(scope: ImportScope, tx: Tx, records: BatchRecords): Promise<string | null> {
    // A revert puts an old GSTIN back; another party may hold it by now, and the unique index would refuse it.
    for (const u of records.updated) {
      const g = typeof u.before.taxId === "string" && looksLikeGstin(u.before.taxId) ? normalizeGstin(u.before.taxId) : null;
      if (!g) continue;
      const res = await tx.execute(sql`select name from parties where tenant_id = ${scope.ctx.tenantId} and tax_id = ${g} and id <> ${u.id} limit 1`);
      const held = (res.rows as { name: string }[])[0];
      if (held) return `GSTIN ${g} is now held by ${scope.label("party", "one").toLowerCase()} ${held.name}, so it cannot be put back.`;
    }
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
      if (r.customer) return `${party} ${r.name} is the ${scope.label("customer", "one").toLowerCase()} of a ${scope.label("project", "one").toLowerCase()}.`;
      if (r.contract) return `${party} ${r.name} is named on a ${scope.label("contract", "one").toLowerCase()}.`;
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
