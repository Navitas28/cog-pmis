import { Injectable } from "@nestjs/common";
import { GSTIN_CHECK_PROBLEM, isValidGstin, looksLikeGstin, normalizeGstin } from "@pmis/shared";
import { and, eq, inArray, sql } from "drizzle-orm";
import { newId } from "../common/tree";
import type { EntityDefinition } from "@pmis/shared";
import type { GstDetails } from "../gst/gst-details";
import { PARTY_GST_FETCH_QUEUE, type PartyGstFetchJob } from "../gst/gst-fetch.job";
import { GstLookupClient, GstLookupError, type GstLookupReason } from "../gst/gst-lookup.client";
import { inTransaction } from "../jobs/in-transaction";
import { JobsService } from "../jobs/jobs.service";
import { uuidArray } from "../imports/sql";
import { partyUses } from "./party-uses";
import { importBatches, parties } from "../db/schema";
import { type BatchRecords, type DbOrTx, type ExistingRecord, type ImportAdapter, type ImportScope, type PlannedRow, RegisterImportAdapter, type Tx } from "../imports/adapter";
import { sameValue, type ValidatedRow } from "../imports/engine";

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

/** What the batch keeps of a lookup's outcome. */
const storedOf = (v: GstDetails | GstLookupError | undefined): Stored | undefined =>
  v === undefined ? undefined : v instanceof GstLookupError ? { error: v.message, reason: v.reason } : { details: v };

/** What a batch kept becomes the lookup's outcome again. A batch kept by the first version of the lookup has no `reason`, only `aboutGstin`. */
const outcomeOf = (k: Stored): GstDetails | GstLookupError => ("details" in k ? k.details : new GstLookupError(k.error, k.reason ?? (k.aboutGstin ? "about_gstin" : "other")));

/** Whether a row changes nothing in the party it matches, so the import skips it and never writes it. */
const unchanged = (def: EntityDefinition, row: Record<string, unknown>, existing: Record<string, unknown> | null): boolean =>
  !!existing && def.fields.filter((f) => f.source !== "computed" && f.key in row).every((f) => sameValue(f, row[f.key], existing[f.key]));

/** The normalised GSTIN a value holds, or null when it is empty or is not shaped like one. */
const gstinOf = (v: unknown): string | null => (typeof v === "string" && looksLikeGstin(v) ? normalizeGstin(v) : null);

/** One lookup's outcome as the batch keeps it between the check and the commit. */
type Stored = { details: GstDetails } | { error: string; reason?: GstLookupReason; aboutGstin?: boolean };

/**
 * Whether the provider has given its final word on a GSTIN: details, or "no such registration". Anything else (no
 * answer yet, a used-up plan, a timeout) is not final, and the background job asks again after the import.
 */
const settled = (k: Stored | undefined): boolean => !!k && ("details" in k || k.reason === "about_gstin" || (k.reason === undefined && !!k.aboutGstin));

/** The fetch columns of a party that waits for nothing: after a revert, or when its GSTIN changed to one that is not looked up. */
const NO_FETCH = { gstLookupState: null, gstLookupGstin: null, gstLookupBatchId: null, gstLookupAttempts: 0, gstLookupLeaseUntil: null, gstFilled: null } as const;

/** The detail fields a GST lookup fills, with the problem; what a changed GSTIN empties. */
const DETAIL_FIELDS = [...GST_FIELDS.map(([f]) => f), "gstProblem"] as const;

/** The fields of `current` that still hold what the background job wrote (`gst_filled`): the job's work, not a person's change. */
const stillAsWritten = (gstFilled: Record<string, string> | null | undefined, current: Record<string, unknown>): string[] =>
  Object.entries(gstFilled ?? {}).filter(([field, written]) => current[field] === written).map(([field]) => field);

const blank = (v: unknown) => v === null || v === undefined || (typeof v === "string" && !v.trim());
/** Most lookups the check makes while the person waits; the rest are fetched by a background job after the commit (ADR 0035). */
const MAX_LOOKUPS = 200;
const PARALLEL_LOOKUPS = 4;

/** Imports parties (domain model 6): tenant records matched by name (ADR 0021). */
@Injectable()
@RegisterImportAdapter()
export class PartyImportAdapter implements ImportAdapter {
  readonly entity = "party" as const;

  constructor(
    private readonly gst: GstLookupClient,
    private readonly jobs: JobsService,
  ) {}

  async load(scope: ImportScope, db: DbOrTx): Promise<ExistingRecord[]> {
    const rows = await db
      .select({ id: parties.id, name: parties.name, roles: parties.roles, taxId: parties.taxId, legalName: parties.legalName, tradeName: parties.tradeName, address: parties.address, state: parties.state, gstStatus: parties.gstStatus, gstProblem: parties.gstProblem, gstLookupState: parties.gstLookupState, gstLookupBatchId: parties.gstLookupBatchId, gstFilled: parties.gstFilled })
      .from(parties).where(eq(parties.tenantId, scope.ctx.tenantId));
    return rows.map(({ id, gstFilled, gstLookupBatchId, ...values }) => {
      // A revert asks whether people changed a party since the import. What this import's background job wrote is not their
      // change: a value still as the job left it reads as the blank the import left. A value someone changed since differs,
      // and holds the revert. Work of another import's job is not this import's to undo, so it is left as it is.
      if (scope.phase === "revert" && gstLookupBatchId === scope.batchId) {
        for (const field of stillAsWritten(gstFilled, values)) (values as Record<string, unknown>)[field] = null;
      }
      return { id, values: { ...values, gstLookupBatchId } };
    });
  }

  /**
   * What happens to the background fetch of a row's party (ADR 0035). Decided on whether the GSTIN has been checked, not on
   * whether details are there:
   * - `pending`: the GSTIN is valid, the lookup is set up and the provider has not given its final word. A party checked
   *   before (done, same GSTIN) is not asked again, and one already waiting for the same GSTIN keeps its place and its import.
   * - `done`: the check settled it (details, or no such registration), so the Parties list says so and a failed one is cleared.
   * - `"clear"`: the GSTIN changed to one that is not looked up, so what waited for the old number does not wait any more.
   * - `undefined`: leave the party's fetch columns as they are.
   */
  private fetchState(row: Record<string, unknown>, existing: Record<string, unknown> | null, kept: Record<string, Stored>): { state: "pending" | "done"; gstin: string; changed: boolean } | "clear" | undefined {
    if (!("taxId" in row)) return undefined;
    const gstin = gstinOf(row.taxId);
    const changed = !!existing && normalizeGstin(String(existing.taxId ?? "")) !== normalizeGstin(String(row.taxId ?? ""));
    if (gstin && isValidGstin(gstin) && this.gst.configured) {
      const same = !!existing && !changed;
      const was = same ? existing!.gstLookupState : null;
      if (settled(kept[gstin])) return was === "done" ? undefined : { state: "done", gstin, changed };
      if (was === "done" || was === "pending") return undefined;
      return { state: "pending", gstin, changed };
    }
    return changed || existing?.gstLookupState === "pending" ? "clear" : undefined;
  }

  /** The party columns a row's background fetch sets, and whether it waits (`pending`). */
  private fetchColumns(scope: ImportScope, r: PlannedRow, kept: Record<string, Stored>): Record<string, unknown> {
    const s = this.fetchState(r.row, r.existing, kept);
    if (s === undefined) return {};
    if (s === "clear") return NO_FETCH;
    // Only a party that waits belongs to this import's fetch: the job and the notification find it by this import.
    const own = s.state === "pending" ? { gstLookupBatchId: scope.batchId, gstFilled: null } : s.changed ? { gstFilled: null } : {};
    return { gstLookupState: s.state, gstLookupGstin: s.gstin, gstLookupAttempts: 0, gstLookupLeaseUntil: null, ...own };
  }

  async apply(scope: ImportScope, tx: Tx, rows: PlannedRow[]): Promise<void> {
    // The check's lookups tell which GSTINs still wait for the background job; the commit makes no provider call (ADR 0035).
    const kept = this.gst.configured ? await this.keptLookups(scope, tx) : {};
    const fetching = new Map(rows.map((r) => [r, this.fetchColumns(scope, r, kept)]));
    const creates = rows.filter((r) => r.action === "create");
    for (const r of creates) r.recordId = newId();
    for (let i = 0; i < creates.length; i += 500) {
      await tx.insert(parties).values(
        creates.slice(i, i + 500).map((r) => ({ ...columns(r.values), ...fetching.get(r), id: r.recordId!, tenantId: scope.ctx.tenantId, name: String(r.values.name) })),
      );
    }
    for (const r of rows.filter((x) => x.action === "update")) {
      // A changed GSTIN empties the details of the old one explicitly, whatever the plan read: the background job may have
      // saved them for the old number after the plan read the party blank, and a later fetch fills blanks only.
      const emptied = "taxId" in r.values ? Object.fromEntries(DETAIL_FIELDS.map((f) => [f, blank(r.row[f]) ? null : String(r.row[f])])) : {};
      await tx.update(parties).set({ ...emptied, ...columns(r.values), ...fetching.get(r) }).where(and(eq(parties.id, r.recordId!), eq(parties.tenantId, scope.ctx.tenantId)));
    }
    // The job is queued in this transaction, so it exists only if the commit does, and never holds the commit while it waits for the provider.
    if ([...fetching.values()].some((c) => c.gstLookupState === "pending")) {
      await this.jobs.send<PartyGstFetchJob>(PARTY_GST_FETCH_QUEUE, { tenantId: scope.ctx.tenantId }, inTransaction(tx));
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
   * number alone shows (not a GSTIN, a wrong check digit) are never stored; the list works them out. A file never
   * writes the problem itself: whatever a "GST problem" column holds is dropped here.
   * When a party's GSTIN changes, what was saved from the old one is emptied first, also what the sheet repeats of it
   * (an export of the parties, one GSTIN edited, then imported again), so it cannot outlive its number.
   * The check step keeps what it looked up with the batch, and the commit reads that and never asks the provider
   * inside its transaction, so the commit saves what the check showed.
   */
  async prepare(scope: ImportScope, rows: (ValidatedRow & { row: Record<string, unknown> })[], existing: ExistingRecord[], db: DbOrTx): Promise<string[]> {
    const warn = (r: ValidatedRow, message: string) => r.issues.push({ field: "taxId", column: null, message, level: "warning" });
    const saved = new Map(existing.map((e) => [String(e.values.name).trim().toLowerCase(), e]));
    const valid: (ValidatedRow & { row: Record<string, unknown> })[] = [];
    for (const r of rows) {
      delete r.row.gstProblem;
      // A file with no GSTIN column says nothing about it: the party keeps its details and its problem.
      if (!("taxId" in r.row)) continue;
      const typed = typeof r.row.taxId === "string" ? r.row.taxId.trim() : "";
      if (gstinOf(typed)) r.row.taxId = gstinOf(typed);
      const old = saved.get(String(r.row.name).trim().toLowerCase());
      // Both sides the same way, so an unchanged tax id that is not a GSTIN (a PAN kept as typed) is not a change.
      const changed = !!old && normalizeGstin(String(old.values.taxId ?? "")) !== normalizeGstin(typed);
      if (changed) {
        for (const [field] of GST_FIELDS) if (blank(r.row[field]) || r.row[field] === old!.values[field]) r.row[field] = null;
      }
      if (changed || !typed || !isValidGstin(typed)) r.row.gstProblem = null;
      if (!typed) continue;
      if (!looksLikeGstin(typed)) warn(r, `"${typed.slice(0, 30)}" is not a GSTIN, so no details were fetched. Only a 15-character GSTIN is accepted.`);
      else if (!isValidGstin(typed)) warn(r, `${GSTIN_CHECK_PROBLEM} No details were fetched.`);
      else valid.push(r);
    }
    if (!valid.length) return [];
    if (!this.gst.configured) return [`${valid.length === 1 ? "1 row has" : `${valid.length} rows have`} a GSTIN, but the GST lookup is not set up, so their details were not filled in.`];

    // The commit reads what the check kept; the check asks again, so a lookup that failed then can be retried.
    const kept = scope.phase === "commit" ? await this.keptLookups(scope, db) : {};
    const found = new Map<string, GstDetails | GstLookupError>();
    for (const [g, k] of Object.entries(kept)) found.set(g, outcomeOf(k));
    // The commit never calls the provider, inside its transaction: a GSTIN the check did not reach imports without details, as the check showed.
    const todo = scope.phase === "commit" ? [] : [...new Set(valid.map((r) => String(r.row.taxId)))].filter((g) => !found.has(g));
    const warnings: string[] = [];
    const queue = todo.slice(0, MAX_LOOKUPS);
    // Once the plan is used up or the key refused nothing more is asked: the rest wait for the background job, which tries again later.
    let halted: GstLookupReason | null = null;
    await Promise.all(
      Array.from({ length: Math.min(PARALLEL_LOOKUPS, queue.length) }, async () => {
        for (let g = queue.shift(); g !== undefined && !halted; g = queue.shift()) {
          try {
            found.set(g, await this.gst.lookup(g));
          } catch (e) {
            const error = e instanceof GstLookupError ? e : new GstLookupError("The GST lookup failed.");
            if (error.halts) halted = error.reason;
            found.set(g, error);
          }
        }
      }),
    );
    if (scope.phase !== "commit") await this.keepLookups(scope, db, found);
    // What the background job will fetch after the commit: the GSTINs of rows that are saved (not a row that changes nothing, which is
    // never written) and that the check did not settle.
    const asKept = Object.fromEntries([...found].map(([g, v]) => [g, storedOf(v)!]));
    const later = new Set<string>();
    for (const r of valid) {
      const old = saved.get(String(r.row.name).trim().toLowerCase())?.values ?? null;
      const s = this.fetchState(r.row, old, asKept);
      if (s && s !== "clear" && s.state === "pending" && !unchanged(scope.definition, r.row, old)) later.add(String(r.row.taxId));
    }
    if (scope.phase !== "commit" && later.size) {
      const n = later.size === 1 ? "1 GSTIN" : `${later.size} GSTINs`;
      const why = halted === "quota" ? "The GST lookup limit for this plan is used up. " : halted === "refused_key" ? "The GST lookup refused the key. " : "";
      warnings.push(`${why}${n} will be fetched after the import, in the background${why ? ", when the lookup allows" : ""}; you are told when they are done.`);
    }
    for (const r of valid) {
      const hit = found.get(String(r.row.taxId));
      if (hit === undefined) warn(r, "Details will be fetched after the import.");
      else if (hit instanceof GstLookupError && !hit.aboutGstin) warn(r, `Details were not fetched yet: ${hit.message} They will be tried again after the import.`);
      else if (hit instanceof GstLookupError) {
        warn(r, `Details were not fetched: ${hit.message}`);
        // Only what the provider says about this GSTIN is kept; a refused key or a lookup that did not answer says nothing about it.
        r.row.gstProblem = hit.message;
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

  private async keptLookups(scope: ImportScope, db: DbOrTx): Promise<Record<string, Stored>> {
    const [b] = await db.select({ lookups: importBatches.lookups }).from(importBatches).where(and(eq(importBatches.id, scope.batchId), eq(importBatches.tenantId, scope.ctx.tenantId)));
    return (b?.lookups ?? {}) as Record<string, Stored>;
  }

  /** Keeps the check's answers with the batch, replacing those of an earlier check. */
  private async keepLookups(scope: ImportScope, db: DbOrTx, found: Map<string, GstDetails | GstLookupError>) {
    const lookups: Record<string, Stored> = {};
    for (const [g, v] of found) lookups[g] = storedOf(v)!;
    await db.update(importBatches).set({ lookups }).where(and(eq(importBatches.id, scope.batchId), eq(importBatches.tenantId, scope.ctx.tenantId)));
  }

  /** One party per GSTIN: a row whose GSTIN already belongs to another party, or to an earlier row, is refused. */
  check(scope: ImportScope, rows: PlannedRow[], existing: ExistingRecord[]): void {
    // A party's id, or `row:<n>` for a row of the file that would create one.
    const owner = new Map<string, { id: string; name: string }>();
    for (const e of existing) {
      const g = gstinOf(e.values.taxId);
      if (g) owner.set(g, { id: e.id, name: String(e.values.name) });
    }
    for (const r of rows) {
      if (r.action !== "create" && r.action !== "update" && r.action !== "skip") continue;
      const g = gstinOf(r.row.taxId);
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
      const g = gstinOf(u.before.taxId);
      if (!g) continue;
      const res = await tx.execute(sql`select name from parties where tenant_id = ${scope.ctx.tenantId} and tax_id = ${g} and id <> ${u.id} limit 1`);
      const held = (res.rows as { name: string }[])[0];
      if (held) return `GSTIN ${g} is now held by ${scope.label("party", "one").toLowerCase()} ${held.name}, so it cannot be put back.`;
    }
    if (!records.created.length) return null;
    const res = await tx.execute(sql`
      select p.id, p.name,
        exists (select 1 from memberships m where m.party_id = p.id and m.tenant_id = p.tenant_id) as member,
        exists (select 1 from projects pr where pr.customer_party_id = p.id and pr.tenant_id = p.tenant_id) as customer,
        exists (select 1 from contracts c where c.party_id = p.id and c.tenant_id = p.tenant_id) as contract
      from parties p
      where p.tenant_id = ${scope.ctx.tenantId} and p.id = any(${uuidArray(records.created)})
    `);
    const party = scope.label("party", "one");
    const created = res.rows as { id: string; name: string; member: boolean; customer: boolean; contract: boolean }[];
    for (const r of created) {
      if (r.customer) return `${party} ${r.name} is the ${scope.label("customer", "one").toLowerCase()} of a ${scope.label("project", "one").toLowerCase()}.`;
      if (r.contract) return `${party} ${r.name} is named on a ${scope.label("contract", "one").toLowerCase()}.`;
      if (r.member) return `${party} ${r.name} has people who work for it.`;
    }
    // Anything else that points at a party (an order, a proposal, an expense, a snag) would stop the delete with a raw database error.
    const used = await partyUses(tx, scope.ctx.tenantId, created.map((r) => r.id), scope.label);
    for (const r of created) {
      const uses = used.get(r.id);
      if (uses) return `${party} ${r.name} is in use (${uses.join(", ")}).`;
    }
    return null;
  }

  async revert(scope: ImportScope, tx: Tx, records: BatchRecords): Promise<void> {
    if (records.created.length) await tx.delete(parties).where(and(eq(parties.tenantId, scope.ctx.tenantId), inArray(parties.id, records.created)));
    if (!records.updated.length) return;
    // What this import's background job filled in goes first, so details of the new GSTIN do not stay beside the old one; only a
    // value still as the job left it. A party whose fetch belongs to another import (an earlier import's job filled it, or still
    // waits for it) keeps its details and its state: this revert does not undo work it did not start.
    const filled = await tx
      .select({ id: parties.id, gstFilled: parties.gstFilled, gstLookupBatchId: parties.gstLookupBatchId, legalName: parties.legalName, tradeName: parties.tradeName, address: parties.address, state: parties.state, gstStatus: parties.gstStatus, gstProblem: parties.gstProblem })
      .from(parties)
      .where(and(eq(parties.tenantId, scope.ctx.tenantId), inArray(parties.id, records.updated.map((u) => u.id))));
    const jobs = new Map(filled.map((f) => [f.id, f]));
    for (const u of records.updated) {
      const f = jobs.get(u.id);
      const own = f?.gstLookupBatchId === scope.batchId;
      const clear: Columns = {};
      if (f && own) for (const field of stillAsWritten(f.gstFilled, f)) (clear as Record<string, unknown>)[field] = null;
      await tx
        .update(parties)
        .set({ ...clear, ...columns(u.before), ...(own ? NO_FETCH : {}) })
        .where(and(eq(parties.id, u.id), eq(parties.tenantId, scope.ctx.tenantId)));
    }
  }
}
