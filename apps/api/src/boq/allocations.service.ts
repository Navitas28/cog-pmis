import { BadRequestException, ConflictException, Injectable, NotFoundException } from "@nestjs/common";
import { getPack } from "@pmis/shared";
import { and, eq, sql } from "drizzle-orm";
import { AuditService } from "../common/audit.service";
import { InjectDb, type Db } from "../common/db.module";
import type { RequestContext } from "../common/request-context";
import { allocations, locationNodes } from "../db/schema";
import { ProjectAccessService } from "../projects/project-access.service";
import { pendingQuantities } from "../variations/variation-store";
import { decimal } from "../variations/variation-values";
import { BoqService } from "./boq.service";

export interface AllocationInput {
  boqItemId: string;
  locationNodeId: string;
  quantity: number;
  fromChainage?: number;
  toChainage?: number;
  side?: string;
  layer?: string;
}

const EPS = 1e-6;
const CANCELLED = "This item is cancelled, so it cannot be assigned to locations";

/** Allocation: a leaf BOQ item placed at a location, optionally over a chainage range and layer (domain model 10.4). */
@Injectable()
export class AllocationsService {
  constructor(
    @InjectDb() private readonly db: Db,
    private readonly access: ProjectAccessService,
    private readonly boq: BoqService,
    private readonly audit: AuditService,
  ) {}

  async list(ctx: RequestContext, projectId: string, filter: { boqItemId?: string; locationNodeId?: string }) {
    await this.access.get(ctx, projectId);
    const res = await this.db.execute(sql`
      select a.id, a.boq_item_id, a.location_node_id, a.quantity, a.from_chainage, a.to_chainage, a.side, a.layer,
             n.code as location_code, n.name as location_name, n.node_type,
             b.code as item_code, b.name as item_name, b.unit, b.rate, b.category,
             coalesce((select sum(pe.quantity) from progress_entries pe where pe.allocation_id = a.id and pe.tenant_id = a.tenant_id), 0) as done
      from allocations a
      join location_nodes n on n.id = a.location_node_id
      join boq_items b on b.id = a.boq_item_id
      where a.project_id = ${projectId} and a.tenant_id = ${ctx.tenantId}
        ${filter.boqItemId ? sql`and a.boq_item_id = ${filter.boqItemId}` : sql``}
        ${filter.locationNodeId ? sql`and n.path <@ (select path from location_nodes where id = ${filter.locationNodeId} and tenant_id = ${ctx.tenantId})` : sql``}
      order by b.path, a.from_chainage nulls first, n.path
    `);
    return res.rows.map((r: Record<string, unknown>) => ({
      id: String(r.id),
      boqItemId: String(r.boq_item_id),
      locationNodeId: String(r.location_node_id),
      quantity: String(r.quantity),
      fromChainage: (r.from_chainage as string) ?? null,
      toChainage: (r.to_chainage as string) ?? null,
      side: (r.side as string) ?? null,
      layer: (r.layer as string) ?? null,
      locationCode: String(r.location_code),
      locationName: String(r.location_name),
      nodeType: String(r.node_type),
      itemCode: String(r.item_code),
      itemName: String(r.item_name),
      unit: (r.unit as string) ?? null,
      rate: (r.rate as string) ?? null,
      category: (r.category as string) ?? null,
      doneQuantity: String(r.done),
    }));
  }

  async create(ctx: RequestContext, projectId: string, input: AllocationInput) {
    const project = await this.access.get(ctx, projectId);
    const { item, node } = await this.validate(ctx, project.vertical, projectId, input);
    await this.ensureRemaining(ctx.tenantId, input.boqItemId, await this.limit(ctx, projectId, item), input.quantity);
    const [row] = await this.db
      .insert(allocations)
      .values({
        tenantId: ctx.tenantId,
        projectId,
        boqItemId: item.id,
        locationNodeId: node.id,
        quantity: String(input.quantity),
        fromChainage: input.fromChainage !== undefined ? String(input.fromChainage) : node.fromChainage,
        toChainage: input.toChainage !== undefined ? String(input.toChainage) : node.toChainage,
        side: input.side ?? node.side,
        layer: input.layer ?? null,
      })
      .returning();
    await this.audit.record(ctx, { action: "create", entityType: "allocation", entityId: row!.id, after: row });
    return row!;
  }

  /**
   * Spreads the item's unallocated quantity over all locations of one type under a parent.
   * Linear locations are weighted by chainage length; others share equally.
   */
  async distribute(ctx: RequestContext, projectId: string, input: { boqItemId: string; parentNodeId: string; nodeType: string; layer?: string }) {
    const project = await this.access.get(ctx, projectId);
    const item = await this.boq.getItem(ctx, projectId, input.boqItemId);
    if (!item.isLeaf) throw new BadRequestException("Only items without sub-items can be assigned to locations");
    const parent = await this.db.query.locationNodes.findFirst({ where: and(eq(locationNodes.id, input.parentNodeId), eq(locationNodes.projectId, projectId)) });
    if (!parent) throw new NotFoundException("Location not found");
    const targets = await this.db
      .select()
      .from(locationNodes)
      .where(sql`${locationNodes.projectId} = ${projectId} and ${locationNodes.nodeType} = ${input.nodeType} and ${locationNodes.path} <@ ${parent.path}::ltree`)
      .orderBy(locationNodes.path);
    if (!targets.length) throw new BadRequestException(`No ${input.nodeType} locations under ${parent.name}`);
    if (input.layer && !getPack(project.vertical).layers.some((l) => l.key === input.layer)) throw new BadRequestException("Unknown layer");

    const allocated = await this.allocatedQuantity(ctx.tenantId, item.id);
    if (item.status === "cancelled") throw new ConflictException(CANCELLED);
    const remaining = (await this.limit(ctx, projectId, item)) - allocated;
    if (remaining <= EPS) throw new ConflictException("The full quantity of this item is already assigned");
    const weights = targets.map((t) => (t.fromChainage != null && t.toChainage != null && Number(t.toChainage) > Number(t.fromChainage) ? Number(t.toChainage) - Number(t.fromChainage) : 1));
    const total = weights.reduce((a, b) => a + b, 0);

    let left = remaining;
    const values = targets.map((t, i) => {
      const q = i === targets.length - 1 ? left : Math.round((remaining * weights[i]! * 10000) / total) / 10000;
      left -= q;
      return {
        tenantId: ctx.tenantId,
        projectId,
        boqItemId: item.id,
        locationNodeId: t.id,
        quantity: String(Math.round(q * 10000) / 10000),
        fromChainage: t.fromChainage,
        toChainage: t.toChainage,
        side: t.side,
        layer: input.layer ?? null,
      };
    });
    const rows = await this.db.transaction(async (tx) => {
      const out = await tx.insert(allocations).values(values).returning({ id: allocations.id });
      await this.audit.record(ctx, { action: "distribute", entityType: "allocation", entityId: item.id, after: { count: out.length, quantity: remaining } }, tx);
      return out;
    });
    return { created: rows.length, quantity: remaining };
  }

  async update(ctx: RequestContext, projectId: string, allocationId: string, input: { quantity: number }) {
    await this.access.get(ctx, projectId);
    const a = await this.get(ctx, projectId, allocationId);
    const item = await this.boq.getItem(ctx, projectId, a.boqItemId);
    await this.ensureRemaining(ctx.tenantId, a.boqItemId, await this.limit(ctx, projectId, item), input.quantity - Number(a.quantity));
    const done = await this.db.execute(sql`select coalesce(sum(quantity), 0) as q from progress_entries where allocation_id = ${allocationId} and tenant_id = ${ctx.tenantId}`);
    if (input.quantity + EPS < Number(done.rows[0]?.q ?? 0)) throw new ConflictException(`Quantity cannot be less than the ${Number(done.rows[0]?.q)} already reported as done`);
    const [row] = await this.db.update(allocations).set({ quantity: String(input.quantity) }).where(eq(allocations.id, allocationId)).returning();
    await this.audit.record(ctx, { action: "update", entityType: "allocation", entityId: allocationId, before: a, after: row });
    return row;
  }

  async remove(ctx: RequestContext, projectId: string, allocationId: string) {
    await this.access.get(ctx, projectId);
    const a = await this.get(ctx, projectId, allocationId);
    const used = await this.db.execute(sql`select count(*)::int as n from progress_entries where allocation_id = ${allocationId} and tenant_id = ${ctx.tenantId}`);
    if (Number(used.rows[0]?.n) > 0) throw new ConflictException("Progress has been reported here, so it cannot be removed");
    const planned = await this.db.execute(sql`select count(*)::int as n from baseline_allocations where allocation_id = ${allocationId} and tenant_id = ${ctx.tenantId}`);
    if (Number(planned.rows[0]?.n) > 0) throw new ConflictException("This is part of a frozen baseline, so it cannot be removed");
    const reviewed = await this.db.execute(sql`select count(*)::int as n from period_snapshots where allocation_id = ${allocationId} and tenant_id = ${ctx.tenantId}`);
    if (Number(reviewed.rows[0]?.n) > 0) throw new ConflictException("This is part of a closed period review, so it cannot be removed");
    const measured = await this.db.execute(sql`select count(*)::int as n from measurements where allocation_id = ${allocationId} and tenant_id = ${ctx.tenantId}`);
    if (Number(measured.rows[0]?.n) > 0) throw new ConflictException("Work has been measured here, so it cannot be removed");
    await this.db.delete(allocations).where(eq(allocations.id, allocationId));
    await this.audit.record(ctx, { action: "delete", entityType: "allocation", entityId: allocationId, before: a });
  }

  private async get(ctx: RequestContext, projectId: string, id: string) {
    const a = await this.db.query.allocations.findFirst({ where: and(eq(allocations.id, id), eq(allocations.projectId, projectId), eq(allocations.tenantId, ctx.tenantId)) });
    if (!a) throw new NotFoundException("Allocation not found");
    return a;
  }

  private async validate(ctx: RequestContext, vertical: string, projectId: string, input: AllocationInput) {
    const item = await this.boq.getItem(ctx, projectId, input.boqItemId);
    if (!item.isLeaf) throw new BadRequestException("Only items without sub-items can be assigned to locations");
    if (item.status === "cancelled") throw new ConflictException(CANCELLED);
    if (!(input.quantity > 0)) throw new BadRequestException("Quantity must be more than zero");
    const node = await this.db.query.locationNodes.findFirst({ where: and(eq(locationNodes.id, input.locationNodeId), eq(locationNodes.projectId, projectId), eq(locationNodes.tenantId, ctx.tenantId)) });
    if (!node) throw new NotFoundException("Location not found");
    const pack = getPack(vertical);
    if (input.layer && !pack.layers.some((l) => l.key === input.layer)) throw new BadRequestException("Unknown layer");
    if (input.fromChainage !== undefined || input.toChainage !== undefined) {
      if (input.fromChainage === undefined || input.toChainage === undefined) throw new BadRequestException("Give both start and end chainage");
      if (input.toChainage < input.fromChainage) throw new BadRequestException("End chainage must not be before start chainage");
      if (node.fromChainage != null && node.toChainage != null && (input.fromChainage < Number(node.fromChainage) - EPS || input.toChainage > Number(node.toChainage) + EPS)) {
        throw new BadRequestException("Chainage range must lie inside the location's range");
      }
    }
    return { item, node };
  }

  /**
   * How much of an item may be placed: its current quantity plus increases waiting on submitted variations. Work may
   * run ahead of a variation's approval (product owner decision, backlog C2); the item position view flags it.
   */
  private async limit(ctx: RequestContext, projectId: string, item: { id: string; quantity: string | null }) {
    const pending = (await pendingQuantities(this.db, ctx.tenantId, projectId)).get(item.id);
    return Number(decimal.add(item.quantity ?? "0", pending?.increase ?? "0"));
  }

  private async allocatedQuantity(tenantId: string, itemId: string) {
    const res = await this.db.execute(sql`select coalesce(sum(quantity), 0) as q from allocations where boq_item_id = ${itemId} and tenant_id = ${tenantId}`);
    return Number(res.rows[0]?.q ?? 0);
  }

  private async ensureRemaining(tenantId: string, itemId: string, itemQty: number, adding: number) {
    const allocated = await this.allocatedQuantity(tenantId, itemId);
    if (allocated + adding > itemQty + EPS) {
      const left = Math.max(0, itemQty - allocated);
      throw new ConflictException(`Only ${Math.round(left * 1000) / 1000} is left to assign for this item`);
    }
  }
}
