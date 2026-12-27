import { Injectable, Logger, type OnApplicationBootstrap } from "@nestjs/common";
import { isValidGstin, normalizeGstin } from "@pmis/shared";
import { sql } from "drizzle-orm";
import { type Db, InjectDb } from "../common/db.module";
import { tenantLabels } from "../common/labels";
import { inTransaction } from "../jobs/in-transaction";
import { JobsService } from "../jobs/jobs.service";
import { NotificationsService } from "../notifications/notifications.service";
import type { GstDetails } from "./gst-details";
import { GstLookupClient, GstLookupError } from "./gst-lookup.client";

/** Queue of the background GST fetch (ADR 0035). A payload with a `tenantId` is one company's run; without, the sweep over all companies. */
export const PARTY_GST_FETCH_QUEUE = "parties.gst_fetch";
export interface PartyGstFetchJob {
  tenantId?: string;
}
/** Every six hours: finds companies with parties still pending (also after a restart or a used-up plan) and companies whose import is finished but not yet told. */
export const PARTY_GST_FETCH_CRON = "0 */6 * * *";

/** Parties one step takes, and how many are asked of the provider at once. The free plan answers in 2 to 3 seconds. */
const STEP = 20;
const PARALLEL = 4;
/** A party claimed by a run is held this long; a run that dies leaves it to expire and the next run takes it. */
const LEASE_MINUTES = 5;
/** A party whose lookup failed for a reason that is not about its GSTIN is not tried again within this run, but is on the next. */
const RETRY_AFTER_MINUTES = 30;
/** Failed tries (timeouts, refused key) before a party is marked failed. A used-up plan is not a failed try. */
const MAX_ATTEMPTS = 3;
/** One run stops here and queues itself again, well inside the queue's 15 minutes. */
const RUN_BUDGET_MS = 8 * 60 * 1000;
/** After the plan's limit is used up (or the key is refused), the provider is not asked again for this long (`gst_fetch_cooldown`). */
const COOLDOWN_HOURS = 6;
/** GSTINs named in the notification; the rest are counted. */
const NOTE_LIMIT = 10;

const blank = (column: string) => sql.raw(`coalesce(btrim(${column}), '') = ''`);

type Claimed = { id: string; name: string; tax_id: string | null; gst_lookup_gstin: string | null; gst_lookup_batch_id: string | null; gst_lookup_attempts: number };

/**
 * The background fetch of GST details for parties an import saved without them (ADR 0035, issue 19). The import's commit
 * marks such parties `pending` and queues this job in its own transaction; the job takes them in small steps, outside any
 * long transaction, and tells the person who imported once their file is done.
 *
 * - **Safe to run twice, on many instances.** A party is claimed with a lease (`FOR UPDATE SKIP LOCKED`), so two runs never
 *   fetch the same one, and the person is told once (`import_batches.gst_notified_at` is claimed with the notification).
 * - **Survives a restart.** The work list is the `pending` state in the database, not memory. A run that stops queues itself
 *   again as a job (also in the database), a cut-off run's leases expire, and the six-hourly sweep finds anything left.
 * - **Never writes against a changed GSTIN.** The answer is written only where the party still holds the GSTIN it was
 *   looked up for; a party whose GSTIN changed meanwhile was queued again (or cleared) by the import that changed it.
 * - **Fills blanks only.** What people or a sheet gave is kept, and what was written is remembered (`gst_filled`), so a
 *   revert can tell the job's values from people's changes.
 * - **Used-up plan.** The run stops, keeps the rest pending, and the provider is left alone for six hours. The cooldown is a
 *   row in the database (`gst_fetch_cooldown`), so it outlives a restart and holds on every instance. Whoever sets it also
 *   queues, in the same transaction, one job with `startAfter` that wakes the fetch when it ends; the cooldown is claimed
 *   with a conditional update, so many instances finding the plan used up queue one job, not many. If that job is lost, the
 *   six-hourly sweep and the start-up sweep still find the pending parties once the cooldown is over, and they never ask the
 *   provider while it lasts. If the plan is still used up when the job runs, the first refused call starts the next cooldown.
 */
@Injectable()
export class PartyGstFetch implements OnApplicationBootstrap {
  private readonly log = new Logger("PartyGstFetch");

  constructor(
    @InjectDb() private readonly db: Db,
    private readonly jobs: JobsService,
    private readonly gst: GstLookupClient,
    private readonly notifications: NotificationsService,
  ) {}

  async onApplicationBootstrap() {
    await this.jobs.work<PartyGstFetchJob>(PARTY_GST_FETCH_QUEUE, (job) => this.handle(job ?? {}));
    await this.jobs.schedule(PARTY_GST_FETCH_QUEUE, PARTY_GST_FETCH_CRON);
    // A restart takes up the work at once instead of at the next sweep: a run cut off by the stop left its leases to expire. The
    // sweep finds pending parties and finished imports not yet told, and leaves the provider alone while a cooldown lasts.
    await this.jobs.send<PartyGstFetchJob>(PARTY_GST_FETCH_QUEUE, {}).catch((e: Error) => this.log.warn(`Could not queue the start-up sweep: ${e.message}`));
  }

  /** Whether the provider is being left alone: a cooldown set by any instance, any process, is still running. */
  async isPaused(): Promise<boolean> {
    const res = await this.db.execute(sql`select 1 from gst_fetch_cooldown where id = 1 and paused_until > now()`);
    return res.rows.length > 0;
  }

  /**
   * Starts the cooldown, and queues the job that ends it, in one transaction. The conditional update claims the cooldown:
   * it changes the row only when none is running, so of many workers that find the plan used up at once, one claims it and
   * queues the one delayed job; the rest see a cooldown running and queue nothing.
   */
  private async pause(reason: string): Promise<void> {
    const claimed = await this.db.transaction(async (tx) => {
      const res = await tx.execute(sql`
        insert into gst_fetch_cooldown (id, paused_until, reason) values (1, now() + ${`${COOLDOWN_HOURS} hours`}::interval, ${reason.slice(0, 300)})
        on conflict (id) do update set paused_until = excluded.paused_until, reason = excluded.reason
        where gst_fetch_cooldown.paused_until is null or gst_fetch_cooldown.paused_until <= now()
        returning paused_until`);
      const row = res.rows[0] as { paused_until: Date | string } | undefined;
      if (!row) return false;
      await this.jobs.send<PartyGstFetchJob>(PARTY_GST_FETCH_QUEUE, {}, { ...inTransaction(tx), startAfter: new Date(row.paused_until) });
      return true;
    });
    if (claimed) this.log.warn(`GST fetch paused for ${COOLDOWN_HOURS} hours: ${reason}`);
  }

  /** One job: a company's run, or the sweep over every company with work. */
  async handle(job: PartyGstFetchJob): Promise<void> {
    if (job.tenantId) {
      const more = await this.runTenant(job.tenantId, Date.now() + RUN_BUDGET_MS);
      // Still pending and the provider can answer: carry on as a new job, so a restart between the two loses nothing.
      if (more && !(await this.isPaused())) await this.jobs.send<PartyGstFetchJob>(PARTY_GST_FETCH_QUEUE, { tenantId: job.tenantId });
      return;
    }
    // While a cooldown runs nothing can be fetched, so only the companies whose finished imports are still to be told are sent.
    const paused = await this.isPaused();
    const tenants = (await this.db.execute(sql`select id from tenants order by id`)).rows as { id: string }[];
    for (const t of tenants) {
      if (await this.hasSweepWork(t.id, paused)) await this.jobs.send<PartyGstFetchJob>(PARTY_GST_FETCH_QUEUE, { tenantId: t.id });
    }
  }

  /** Whether a company has parties to fetch (not while the cooldown lasts) or a finished import whose person is still to be told. */
  private async hasSweepWork(tenantId: string, paused: boolean): Promise<boolean> {
    const res = await this.db.execute(sql`
      select 1 where
        (${!paused} and exists (select 1 from parties where tenant_id = ${tenantId} and gst_lookup_state = 'pending'))
        or exists (
          select 1 from parties p join import_batches b on b.id = p.gst_lookup_batch_id and b.tenant_id = p.tenant_id
          where p.tenant_id = ${tenantId} and p.gst_lookup_state in ('done', 'failed') and b.gst_notified_at is null)`);
    return res.rows.length > 0;
  }

  /**
   * Fetches a company's pending parties step by step until none is left, the plan is used up or the budget ends, then
   * tells the people whose imports are finished. Returns whether pending parties remain that a later run should take.
   */
  async runTenant(tenantId: string, deadline = Date.now() + RUN_BUDGET_MS): Promise<boolean> {
    let more = false;
    if (this.gst.configured) {
      while (!(await this.isPaused())) {
        if (Date.now() > deadline) {
          more = true;
          break;
        }
        const claimed = await this.claim(tenantId);
        if (!claimed.length) break;
        await this.fetch(tenantId, claimed);
      }
    }
    await this.notifyFinished(tenantId);
    if (!more) return false;
    return await this.hasWork(tenantId);
  }

  private async hasWork(tenantId: string): Promise<boolean> {
    const res = await this.db.execute(sql`
      select 1 from parties where tenant_id = ${tenantId} and gst_lookup_state = 'pending' and (gst_lookup_lease_until is null or gst_lookup_lease_until < now()) limit 1`);
    return res.rows.length > 0;
  }

  /** Takes up to a step of pending parties for this run. A party whose GSTIN no longer matches what it was queued for is released, not fetched. */
  private async claim(tenantId: string): Promise<Claimed[]> {
    const res = await this.db.execute(sql`
      update parties p set gst_lookup_lease_until = now() + ${`${LEASE_MINUTES} minutes`}::interval
      where p.tenant_id = ${tenantId} and p.id in (
        select id from parties
        where tenant_id = ${tenantId} and gst_lookup_state = 'pending' and (gst_lookup_lease_until is null or gst_lookup_lease_until < now())
        order by gst_lookup_batch_id, id
        limit ${STEP}
        for update skip locked)
      returning p.id, p.name, p.tax_id, p.gst_lookup_gstin, p.gst_lookup_batch_id, p.gst_lookup_attempts`);
    const claimed: Claimed[] = [];
    for (const c of res.rows as Claimed[]) {
      const g = normalizeGstin(c.tax_id ?? "");
      if (g && g === c.gst_lookup_gstin && isValidGstin(g)) claimed.push(c);
      else await this.clear(tenantId, c.id);
    }
    return claimed;
  }

  /** A party that waits for a GSTIN it no longer holds does not wait any more. */
  private async clear(tenantId: string, id: string) {
    await this.db.execute(sql`
      update parties set gst_lookup_state = null, gst_lookup_gstin = null, gst_lookup_batch_id = null, gst_lookup_attempts = 0, gst_lookup_lease_until = null
      where id = ${id} and tenant_id = ${tenantId} and gst_lookup_state = 'pending'`);
  }

  /** Looks up a step's parties, a few at a time, and stops asking once the plan is used up. */
  private async fetch(tenantId: string, claimed: Claimed[]) {
    const queue = [...claimed];
    const open = new Set(claimed.map((c) => c.id));
    // Set when a lookup found the plan used up or the key refused: the workers of this step stop asking.
    let halted = false;
    await Promise.all(
      Array.from({ length: Math.min(PARALLEL, queue.length) }, async () => {
        for (let c = queue.shift(); c !== undefined && !halted; c = queue.shift()) {
          open.delete(c.id);
          if (await this.one(tenantId, c)) halted = true;
        }
      }),
    );
    // Parties of this step the run did not reach (it stopped on a used-up plan) go back at once.
    if (open.size) {
      await this.db.execute(sql`update parties set gst_lookup_lease_until = null where tenant_id = ${tenantId} and gst_lookup_state = 'pending' and id in (${sql.join([...open].map((id) => sql`${id}`), sql`, `)})`);
    }
  }

  /** Looks one party up and writes the answer. True when the provider cannot be asked any more (the cooldown has begun). */
  private async one(tenantId: string, c: Claimed): Promise<boolean> {
    const gstin = c.gst_lookup_gstin!;
    try {
      const details = await this.gst.lookup(gstin);
      if (!(await this.save(tenantId, c, gstin, details))) await this.release(tenantId, c.id);
      return false;
    } catch (e) {
      const error = e instanceof GstLookupError ? e : new GstLookupError("The GST lookup failed.");
      if (error.aboutGstin) {
        if (!(await this.saveProblem(tenantId, c, gstin, error.message))) await this.release(tenantId, c.id);
        return false;
      }
      if (error.halts) {
        // Nothing more can be asked now: this party and the rest of the step go back to waiting, and the sweep tries later.
        await this.pause(error.message);
        await this.db.execute(sql`update parties set gst_lookup_lease_until = null where id = ${c.id} and tenant_id = ${tenantId} and gst_lookup_state = 'pending'`);
        if (error.reason === "refused_key") await this.failedTry(tenantId, c);
        return true;
      }
      await this.failedTry(tenantId, c);
    }
    return false;
  }

  /**
   * A party whose answer was not written (`save` changed no row): its GSTIN changed during the lookup, and the import that
   * changed it queued it again. It is let go, so the run takes it again for the GSTIN it holds now.
   */
  private async release(tenantId: string, id: string) {
    await this.db.execute(sql`update parties set gst_lookup_lease_until = null where id = ${id} and tenant_id = ${tenantId} and gst_lookup_state = 'pending'`);
  }

  /** A try that said nothing about the GSTIN: counted, and after the last one the party is marked failed, never left pending for ever. */
  private async failedTry(tenantId: string, c: Claimed) {
    await this.db.execute(sql`
      update parties set
        gst_lookup_attempts = gst_lookup_attempts + 1,
        gst_lookup_state = case when gst_lookup_attempts + 1 >= ${MAX_ATTEMPTS} then 'failed' else gst_lookup_state end,
        gst_lookup_lease_until = case when gst_lookup_attempts + 1 >= ${MAX_ATTEMPTS} then null else now() + ${`${RETRY_AFTER_MINUTES} minutes`}::interval end
      where id = ${c.id} and tenant_id = ${tenantId} and gst_lookup_state = 'pending' and gst_lookup_gstin = ${c.gst_lookup_gstin}`);
  }

  /**
   * Writes an answer, only where the party still holds the GSTIN it was looked up for and still waits. Each detail is
   * filled only while it is blank; what was written is kept in `gst_filled`. False when nothing was written.
   */
  private async save(tenantId: string, c: Claimed, gstin: string, d: GstDetails): Promise<boolean> {
    const inactive = d.status && !/^active$/i.test(d.status) ? `The GST registration is ${d.status.toLowerCase()}, not active.` : null;
    const fill = (column: string, value: string | null | undefined) => sql`case when ${blank(column)} and ${value ?? null}::text is not null then ${value ?? null}::text else ${sql.raw(column)} end`;
    const written = (key: string, column: string, value: string | null | undefined) => sql`${sql.raw(`'${key}'`)}, case when ${blank(column)} then ${value ?? null}::text end`;
    const res = await this.db.execute(sql`
      update parties set
        gst_filled = jsonb_strip_nulls(jsonb_build_object(
          ${written("legalName", "legal_name", d.legalName)}, ${written("tradeName", "trade_name", d.tradeName)},
          ${written("address", "address", d.address)}, ${written("state", "state", d.state)},
          ${written("gstStatus", "gst_status", d.status)}, 'gstProblem', ${inactive}::text)),
        legal_name = ${fill("legal_name", d.legalName)}, trade_name = ${fill("trade_name", d.tradeName)},
        address = ${fill("address", d.address)}, state = ${fill("state", d.state)}, gst_status = ${fill("gst_status", d.status)},
        gst_problem = ${inactive}::text,
        gst_lookup_state = 'done', gst_lookup_lease_until = null, gst_lookup_attempts = 0
      where id = ${c.id} and tenant_id = ${tenantId} and tax_id = ${gstin} and gst_lookup_gstin = ${gstin} and gst_lookup_state = 'pending'`);
    return (res.rowCount ?? 0) > 0;
  }

  /** The provider has no registration for the GSTIN: its problem is saved, and the party is done. False when nothing was written. */
  private async saveProblem(tenantId: string, c: Claimed, gstin: string, problem: string): Promise<boolean> {
    const res = await this.db.execute(sql`
      update parties set gst_problem = ${problem}::text, gst_filled = jsonb_build_object('gstProblem', ${problem}::text),
        gst_lookup_state = 'done', gst_lookup_lease_until = null, gst_lookup_attempts = 0
      where id = ${c.id} and tenant_id = ${tenantId} and tax_id = ${gstin} and gst_lookup_gstin = ${gstin} and gst_lookup_state = 'pending'`);
    return (res.rowCount ?? 0) > 0;
  }

  /**
   * Tells the person who imported, once, when none of a batch's parties is pending any more. The batch claims its
   * notification and the notification is written in one transaction, so a second run, or another instance, finds it claimed.
   */
  async notifyFinished(tenantId: string): Promise<number> {
    const batches = (
      await this.db.execute(sql`
        select b.id, b.identity_id from import_batches b
        where b.tenant_id = ${tenantId} and b.gst_notified_at is null
          and b.id in (select gst_lookup_batch_id from parties where tenant_id = ${tenantId} and gst_lookup_batch_id is not null and gst_lookup_state in ('done', 'failed'))
          and not exists (select 1 from parties p where p.tenant_id = b.tenant_id and p.gst_lookup_batch_id = b.id and p.gst_lookup_state = 'pending')`)
    ).rows as { id: string; identity_id: string }[];
    let told = 0;
    for (const b of batches) {
      await this.db.transaction(async (tx) => {
        const claimed = await tx.execute(sql`update import_batches set gst_notified_at = now() where id = ${b.id} and tenant_id = ${tenantId} and gst_notified_at is null returning id`);
        if (!claimed.rows.length) return;
        const parties = (
          await tx.execute(sql`
            select name, tax_id, gst_problem, gst_lookup_state from parties
            where tenant_id = ${tenantId} and gst_lookup_batch_id = ${b.id} and gst_lookup_state in ('done', 'failed')
            order by name, id`)
        ).rows as { name: string; tax_id: string; gst_problem: string | null; gst_lookup_state: string }[];
        const { label } = await tenantLabels(tx, tenantId);
        const noun = (n: number) => label("party", n === 1 ? "one" : "many").toLowerCase();
        const failed = parties.filter((p) => p.gst_lookup_state === "failed");
        const flagged = parties.filter((p) => p.gst_lookup_state === "done" && p.gst_problem);
        const lines: string[] = [];
        // The first NOTE_LIMIT of each group are named; for the rest the person is sent to the Parties list, which shows every state and problem.
        const rest = (n: number) => (n > NOTE_LIMIT ? ` and ${n - NOTE_LIMIT} more, see the ${label("party", "many").toLowerCase()} list` : "");
        if (failed.length) lines.push(`${failed.length} ${noun(failed.length)} could not be fetched and stay without details: ${failed.slice(0, NOTE_LIMIT).map((p) => `${p.tax_id} (${p.name})`).join(", ")}${rest(failed.length)}.`);
        if (flagged.length) {
          lines.push(`To check:`);
          for (const p of flagged.slice(0, NOTE_LIMIT)) lines.push(`${p.tax_id} (${p.name}): ${p.gst_problem}`);
          if (flagged.length > NOTE_LIMIT) lines.push(`and ${flagged.length - NOTE_LIMIT} more, see the ${label("party", "many").toLowerCase()} list`);
        }
        const done = parties.length - failed.length;
        const created = await this.notifications.notify(tx, {
          tenantId,
          kind: "gst_lookup_done",
          recipientIds: [b.identity_id],
          projectId: null,
          entityType: "import_batch",
          entityId: b.id,
          actorId: null,
          title: `GST details fetched for ${done} ${noun(done)}`,
          body: lines.length ? lines.join("\n") : null,
        });
        told += created.length;
      });
    }
    return told;
  }
}
