import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from "@nestjs/common";
import { can, decimal, type MeasurementInput, measurementCode, measurementQuantity, type MeasurementRowInput, type MeasurementStatus } from "@pmis/shared";
import { and, eq, sql } from "drizzle-orm";
import type { Tx } from "../approvals/approval-registry";
import { ApprovalsService } from "../approvals/approvals.service";
import { AuditService } from "../common/audit.service";
import { InjectDb, type Db } from "../common/db.module";
import { todayIn } from "../common/dates";
import { isUuid } from "../common/ids";
import type { RequestContext } from "../common/request-context";
import { measurements } from "../db/schema";
import { ProjectAccessService } from "../projects/project-access.service";
import { billLineOrder } from "./bill-math";

/** Record type key of a measurement book entry in the approval engine. The record id is the measurement id. */
export const MEASUREMENT_RECORD = "measurement";

export interface MeasurementView {
  id: string;
  number: number;
  code: string;
  allocationId: string;
  boqItemId: string;
  itemCode: string;
  itemName: string;
  unit: string | null;
  rate: string | null;
  locationName: string;
  /** The location's parent, to tell apart places with the same name. */
  locationParent: string | null;
  layer: string | null;
  measuredOn: string;
  rows: MeasurementRowInput[];
  quantity: string;
  fromChainage: string | null;
  toChainage: string | null;
  note: string | null;
  status: MeasurementStatus;
  createdBy: { id: string; name: string } | null;
  createdAt: string;
  submittedAt: string | null;
  decidedAt: string | null;
}

/** Work reported as a quantity that is not in the measurement book yet, at one allocation (domain model 13). */
export interface ReadyToMeasure {
  allocationId: string;
  itemCode: string;
  itemName: string;
  unit: string | null;
  locationName: string;
  /** The location's parent, to tell apart places with the same name. */
  locationParent: string | null;
  layer: string | null;
  fromChainage: string | null;
  toChainage: string | null;
  /** Reported as a quantity or a chainage range; progress by stage and accepted AI percents are left out. */
  reportedQuantity: string;
  /** Approved measurements. */
  measuredQuantity: string;
  /** Measurements still in draft or waiting for the checker. */
  waitingQuantity: string;
  /** Reported less measured and waiting: always more than zero. */
  readyQuantity: string;
  /** Latest date of work reported here. */
  lastWorkDate: string;
}

type Conn = Db | Tx;

/** Reads measurements with what they measure, newest first. */
export async function measurementViews(db: Conn, tenantId: string, projectId: string, where = sql``): Promise<MeasurementView[]> {
  const res = await db.execute(sql`
    select m.*, m.measured_on::text as measured_on_text, b.id as item_id, b.code as item_code, b.name as item_name, b.unit, b.rate::text as item_rate,
           n.name as location_name, pn.name as location_parent, a.layer, i.name as creator_name
    from measurements m
    join allocations a on a.id = m.allocation_id and a.tenant_id = m.tenant_id
    join boq_items b on b.id = a.boq_item_id and b.tenant_id = m.tenant_id
    join location_nodes n on n.id = a.location_node_id and n.tenant_id = m.tenant_id
    left join location_nodes pn on pn.id = n.parent_id and pn.tenant_id = m.tenant_id
    left join identities i on i.id = m.created_by
    where m.tenant_id = ${tenantId} and m.project_id = ${projectId} ${where}
    order by m.number desc
  `);
  const iso = (v: unknown) => (v === null || v === undefined ? null : new Date(v as string).toISOString());
  return (res.rows as Record<string, unknown>[]).map((r) => ({
    id: String(r.id),
    number: Number(r.number),
    code: measurementCode(Number(r.number)),
    allocationId: String(r.allocation_id),
    boqItemId: String(r.item_id),
    itemCode: String(r.item_code),
    itemName: String(r.item_name),
    unit: (r.unit as string) ?? null,
    rate: r.item_rate === null ? null : decimal.norm(String(r.item_rate)),
    locationName: String(r.location_name),
    locationParent: (r.location_parent as string) ?? null,
    layer: (r.layer as string) ?? null,
    measuredOn: String(r.measured_on_text),
    rows: r.rows as MeasurementRowInput[],
    quantity: decimal.norm(String(r.quantity)),
    fromChainage: r.from_chainage === null ? null : decimal.norm(String(r.from_chainage)),
    toChainage: r.to_chainage === null ? null : decimal.norm(String(r.to_chainage)),
    note: (r.note as string) ?? null,
    status: r.status as MeasurementStatus,
    createdBy: r.created_by ? { id: String(r.created_by), name: String(r.creator_name) } : null,
    createdAt: iso(r.created_at)!,
    submittedAt: iso(r.submitted_at),
    decidedAt: iso(r.decided_at),
  }));
}

/** Loads one measurement of a project, optionally locking it. */
export async function findMeasurement(db: Conn, tenantId: string, projectId: string, id: string, lock = false) {
  if (!isUuid(id)) throw new NotFoundException("Measurement not found");
  const q = db
    .select()
    .from(measurements)
    .where(and(eq(measurements.id, id), eq(measurements.projectId, projectId), eq(measurements.tenantId, tenantId)));
  const [m] = lock ? await q.for("update") : await q;
  if (!m) throw new NotFoundException("Measurement not found");
  return m;
}

/**
 * The measurement book (domain model 13): verified quantities per allocation, never more than is reported there. Anyone on the project
 * records and submits entries; a checker approves them through the approval engine (maker-checker, ADR 0011), and
 * only approved entries count as measured. Approved entries are never edited: a correction is a new entry.
 */
@Injectable()
export class MeasurementsService {
  constructor(
    @InjectDb() private readonly db: Db,
    private readonly access: ProjectAccessService,
    private readonly audit: AuditService,
    private readonly approvals: ApprovalsService,
  ) {}

  async list(ctx: RequestContext, projectId: string, f: { status?: MeasurementStatus; allocationId?: string }) {
    await this.access.get(ctx, projectId);
    if (f.allocationId && !isUuid(f.allocationId)) return [];
    return measurementViews(
      this.db,
      ctx.tenantId,
      projectId,
      sql`${f.status ? sql`and m.status = ${f.status}` : sql``} ${f.allocationId ? sql`and m.allocation_id = ${f.allocationId}` : sql``}`,
    );
  }

  /**
   * Reported work that is not in the measurement book yet, per allocation. Worked out on every read, never stored: a
   * draft, submitted or approved measurement takes its quantity off, and a rejected or deleted one gives it back.
   * A stage or an accepted AI percent is a share of the work and not a measurable quantity, so those entries do not count.
   */
  async ready(ctx: RequestContext, projectId: string): Promise<ReadyToMeasure[]> {
    await this.access.get(ctx, projectId);
    const res = await this.db.execute(sql`
      with reported as (
        select allocation_id, max(work_date)::text as last_work_date,
               -- Never more than the reported total, which a correction of any kind may have brought down.
               least(sum(quantity), coalesce(sum(quantity) filter (where stage is null and (source <> 'ai_accepted' or from_chainage is not null)), 0)) as q
        from progress_entries where project_id = ${projectId} and tenant_id = ${ctx.tenantId} group by allocation_id
      ), booked as (
        select allocation_id, coalesce(sum(quantity) filter (where status = 'approved'), 0) as measured,
               -- As checkReported counts it: a pending correction gives no room until it is approved.
               coalesce(sum(greatest(quantity, 0)) filter (where status in ('draft', 'submitted')), 0) as waiting
        from measurements where project_id = ${projectId} and tenant_id = ${ctx.tenantId} group by allocation_id
      )
      select a.id, b.code, b.name, b.unit, n.name as location_name, pn.name as location_parent, a.layer, a.from_chainage::text as from_chainage, a.to_chainage::text as to_chainage,
             r.last_work_date, r.q::text as reported, coalesce(m.measured, 0)::text as measured, coalesce(m.waiting, 0)::text as waiting
      from reported r
      join allocations a on a.id = r.allocation_id and a.tenant_id = ${ctx.tenantId}
      join boq_items b on b.id = a.boq_item_id and b.tenant_id = a.tenant_id
      join location_nodes n on n.id = a.location_node_id and n.tenant_id = a.tenant_id
      left join location_nodes pn on pn.id = n.parent_id and pn.tenant_id = a.tenant_id
      left join booked m on m.allocation_id = a.id
      where b.status <> 'cancelled' and r.q > coalesce(m.measured, 0) + coalesce(m.waiting, 0)
    `);
    const rows = (res.rows as Record<string, string | null>[]).map((r) => {
      const [reported, measured, waiting] = [r.reported, r.measured, r.waiting].map((v) => decimal.norm(v!)) as [string, string, string];
      return {
        allocationId: r.id!,
        code: r.code!,
        itemCode: r.code!,
        itemName: r.name!,
        unit: r.unit ?? null,
        locationName: r.location_name!,
        locationParent: r.location_parent ?? null,
        layer: r.layer ?? null,
        fromChainage: r.from_chainage === null ? null : decimal.norm(r.from_chainage!),
        toChainage: r.to_chainage === null ? null : decimal.norm(r.to_chainage!),
        reportedQuantity: reported,
        measuredQuantity: measured,
        waitingQuantity: waiting,
        readyQuantity: decimal.sub(reported, decimal.add(measured, waiting)),
        lastWorkDate: r.last_work_date!,
      };
    });
    return billLineOrder(rows).map(({ code: _code, ...r }) => r);
  }

  async get(ctx: RequestContext, projectId: string, id: string): Promise<MeasurementView> {
    await this.access.get(ctx, projectId);
    if (!isUuid(id)) throw new NotFoundException("Measurement not found");
    const [m] = await measurementViews(this.db, ctx.tenantId, projectId, sql`and m.id = ${id}`);
    if (!m) throw new NotFoundException("Measurement not found");
    return m;
  }

  async create(ctx: RequestContext, projectId: string, input: MeasurementInput): Promise<MeasurementView> {
    notInFuture(input, (await this.access.get(ctx, projectId)).timezone);
    const id = await this.db.transaction(async (tx) => {
      await this.checkAllocation(tx, ctx, projectId, input);
      await checkReported(tx, ctx.tenantId, input.allocationId, measurementQuantity(input.rows));
      // Serialise numbering per project.
      await tx.execute(sql`select id from projects where id = ${projectId} and tenant_id = ${ctx.tenantId} for update`);
      const next = Number(((await tx.execute(sql`select coalesce(max(number), 0) + 1 as n from measurements where project_id = ${projectId} and tenant_id = ${ctx.tenantId}`)).rows[0] as { n: number }).n);
      const [m] = await tx
        .insert(measurements)
        .values({ tenantId: ctx.tenantId, projectId, number: next, createdBy: ctx.identityId, ...this.values(input) })
        .returning();
      await this.audit.record(ctx, { action: "create", entityType: "measurement", entityId: m!.id, after: m }, tx);
      return m!.id;
    });
    return this.get(ctx, projectId, id);
  }

  async update(ctx: RequestContext, projectId: string, id: string, input: MeasurementInput): Promise<MeasurementView> {
    notInFuture(input, (await this.access.get(ctx, projectId)).timezone);
    await this.db.transaction(async (tx) => {
      const m = await this.draft(ctx, tx, projectId, id);
      await this.checkAllocation(tx, ctx, projectId, input);
      await checkReported(tx, ctx.tenantId, input.allocationId, measurementQuantity(input.rows), { except: m.id });
      const set = this.values(input);
      await tx.update(measurements).set(set).where(and(eq(measurements.id, m.id), eq(measurements.tenantId, ctx.tenantId)));
      await this.audit.record(ctx, { action: "update", entityType: "measurement", entityId: m.id, before: m, after: set }, tx);
    });
    return this.get(ctx, projectId, id);
  }

  /** Deletes a draft. Submitted and decided entries are records and stay. */
  async remove(ctx: RequestContext, projectId: string, id: string) {
    await this.access.get(ctx, projectId);
    await this.db.transaction(async (tx) => {
      const m = await this.draft(ctx, tx, projectId, id, "delete");
      await tx.delete(measurements).where(and(eq(measurements.id, m.id), eq(measurements.tenantId, ctx.tenantId)));
      await this.audit.record(ctx, { action: "delete", entityType: "measurement", entityId: m.id, before: m }, tx);
    });
  }

  /** Submits a draft for checking through the approval engine (ADR 0011). */
  async submit(ctx: RequestContext, projectId: string, id: string, note?: string) {
    await this.access.get(ctx, projectId);
    const m = await findMeasurement(this.db, ctx.tenantId, projectId, id);
    return this.approvals.submit(ctx, { recordType: MEASUREMENT_RECORD, projectId, recordId: m.id, note });
  }

  // ---------- internals ----------

  private values(input: MeasurementInput) {
    return {
      allocationId: input.allocationId,
      measuredOn: input.measuredOn,
      rows: input.rows,
      quantity: measurementQuantity(input.rows),
      fromChainage: input.fromChainage === undefined ? null : String(input.fromChainage),
      toChainage: input.toChainage === undefined ? null : String(input.toChainage),
      note: input.note || null,
    };
  }

  /** A draft the caller may change: its author, or a role with the action on other people's measurements (edit, or delete to remove). */
  private async draft(ctx: RequestContext, tx: Tx, projectId: string, id: string, action: "edit" | "delete" = "edit") {
    const m = await findMeasurement(tx, ctx.tenantId, projectId, id, true);
    if (m.status !== "draft") throw new ConflictException("This measurement is no longer a draft, so it cannot change. Record a correction as a new measurement instead.");
    if (m.createdBy !== ctx.identityId && !can(ctx.access, "measurements", action)) throw new ForbiddenException("Only the person who recorded this measurement, or someone whose role edits measurements, can change it");
    return m;
  }

  private async checkAllocation(tx: Tx, ctx: RequestContext, projectId: string, input: MeasurementInput) {
    const res = await tx.execute(sql`
      select a.from_chainage::text as from_chainage, a.to_chainage::text as to_chainage, b.status
      from allocations a join boq_items b on b.id = a.boq_item_id and b.tenant_id = a.tenant_id
      where a.id = ${input.allocationId} and a.project_id = ${projectId} and a.tenant_id = ${ctx.tenantId}
    `);
    const a = res.rows[0] as { from_chainage: string | null; to_chainage: string | null; status: string } | undefined;
    if (!a) throw new NotFoundException("Allocation not found");
    if (a.status === "cancelled") throw new ConflictException("This item is cancelled, so no more work can be measured on it");
    if (input.fromChainage !== undefined && a.from_chainage !== null && a.to_chainage !== null) {
      const lo = Math.min(Number(a.from_chainage), Number(a.to_chainage));
      const hi = Math.max(Number(a.from_chainage), Number(a.to_chainage));
      if (input.fromChainage < lo || input.toChainage! > hi) throw new ConflictException("The measured stretch must lie within the allocation's stretch");
    }
  }
}

function notInFuture(input: MeasurementInput, timezone: string) {
  if (input.measuredOn > todayIn(timezone)) throw new BadRequestException("The measurement date cannot be in the future");
}

/** Net approved measured quantity of an allocation, optionally counting one more entry. */
export async function approvedTotal(db: Conn, tenantId: string, allocationId: string, extra = "0") {
  const res = await db.execute(sql`select coalesce(sum(quantity), 0)::text as q from measurements where allocation_id = ${allocationId} and tenant_id = ${tenantId} and status = 'approved'`);
  return decimal.add(decimal.norm((res.rows[0] as { q: string }).q), extra);
}

/**
 * Refuses a measurement of more than the progress reported at its allocation (domain model 13). Every entry counts as
 * reported, one by stage or from the AI with its share of the quantity. What the other measurements there take is left
 * out of the room: the approved ones, and the drafts and submitted ones unless only the approved count (on approval).
 * A correction (a negative quantity) is never refused here. Locks the allocation, so two people cannot both use the
 * same room.
 */
export async function checkReported(tx: Tx, tenantId: string, allocationId: string, quantity: string, opts: { except?: string; approvedOnly?: boolean } = {}) {
  if (decimal.cmp(quantity, "0") <= 0) return;
  // Not a full row lock: progress entries refer to the allocation and must not wait on it.
  await tx.execute(sql`select id from allocations where id = ${allocationId} and tenant_id = ${tenantId} for no key update`);
  const row = (
    await tx.execute(sql`
      select b.unit,
             (select coalesce(sum(pe.quantity), 0) from progress_entries pe where pe.allocation_id = a.id and pe.tenant_id = a.tenant_id)::text as reported,
             -- A pending correction gives no room until it is approved.
             (select coalesce(sum(case when m.status = 'approved' then m.quantity else greatest(m.quantity, 0) end), 0) from measurements m
              where m.allocation_id = a.id and m.tenant_id = a.tenant_id
                and m.status in (${opts.approvedOnly ? sql`'approved'` : sql`'approved', 'submitted', 'draft'`})
                ${opts.except ? sql`and m.id <> ${opts.except}` : sql``})::text as booked
      from allocations a join boq_items b on b.id = a.boq_item_id and b.tenant_id = a.tenant_id
      where a.id = ${allocationId} and a.tenant_id = ${tenantId}
    `)
  ).rows[0] as { unit: string | null; reported: string; booked: string };
  const [reported, booked] = [decimal.norm(row.reported), decimal.norm(row.booked)];
  const room = decimal.sub(reported, booked);
  if (decimal.cmp(quantity, room) <= 0) return;
  const unit = row.unit ? ` ${row.unit}` : "";
  if (decimal.cmp(reported, "0") <= 0) throw new ConflictException("No progress is reported for this work, so it cannot be measured. Record its progress first.");
  if (decimal.cmp(booked, "0") === 0) throw new ConflictException(`Only ${reported}${unit} is reported here, so ${quantity}${unit} cannot be measured. Record the progress first or lower the quantity.`);
  throw new ConflictException(
    `${reported}${unit} is reported here and ${booked}${unit} is already in the measurement book, so ${decimal.cmp(room, "0") > 0 ? `only ${room}${unit} more` : "no more"} can be measured. Record the progress first or lower the quantity.`,
  );
}
