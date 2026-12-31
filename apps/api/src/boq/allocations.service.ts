import { BadRequestException, ConflictException, Injectable, NotFoundException } from "@nestjs/common";
import { getPack } from "@pmis/shared";
import { and, eq, sql } from "drizzle-orm";
import { AuditService } from "../common/audit.service";
import { InjectDb, type Db } from "../common/db.module";
import { projectLabels } from "../common/labels";
import type { RequestContext } from "../common/request-context";
import { allocations, locationNodes } from "../db/schema";
import { linkPendingActivities } from "../schedule/pending-links";
import { ProjectAccessService } from "../projects/project-access.service";
import { pendingQuantities } from "../variations/variation-store";
import { assignable, doneRefusal, itemRefusal, rangeRefusal } from "./allocation-rules";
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

/**
 * Allocation: a leaf BOQ item placed at a location, optionally over a chainage range and layer (domain model 10.4).
 * The rules are shared with the allocation import (allocation-rules.ts).
 */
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
             (select pn.name from location_nodes pn where pn.id = n.parent_id and pn.tenant_id = n.tenant_id) as location_parent,
             b.code as item_code, b.name as item_name, b.unit, b.rate, b.category,
             coalesce((select sum(pe.quantity) from progress_entries pe where pe.allocation_id = a.id and pe.tenant_id = a.tenant_id), 0) as done
      from allocations a
      join location_nodes n on n.id = a.location_node_id
      join boq_items b on b.id = a.boq_item_id
      where a.project_id = ${projectId} and a.tenant_id = ${ctx.tenantId}
        ${filter.boqItemId ? sql`and a.boq_item_id = ${filter.boqItemId}` : sql``}
        ${filter.locationNodeId ? sql`and n.path <@ (select path from location_nodes where id = ${filter.locationNodeId} and tenant_id = ${ctx.tenantId})` : sql``}
      -- In the order of the location tree (sibling order from the root down), as the Locations page lists it: Floor 1
      -- to Floor 5, not the order of their ids in the path.
      order by (select array_agg(lpad(p.sort::text, 10, '0') || p.code || p.id::text order by nlevel(p.path)) from boq_items p where p.tenant_id = a.tenant_id and p.project_id = a.project_id and p.path @> b.path),
        a.from_chainage nulls first,
        (select array_agg(p.sort order by nlevel(p.path)) from location_nodes p where p.tenant_id = a.tenant_id and p.project_id = a.project_id and p.path @> n.path),
        n.code, a.layer nulls first, a.side nulls first, a.id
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
      /** The name of the location above, which tells apart places of the same name ("0+000 to 0+500" of two roads). */
      locationParent: (r.location_parent as string) ?? null,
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
    const { label } = await projectLabels(this.db, ctx.tenantId, projectId);
    return this.db.transaction(async (tx) => {
      const [row] = await tx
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
      await this.audit.record(ctx, { action: "create", entityType: "allocation", entityId: row!.id, after: row }, tx);
      // Activities that name this work by location and items, and are linked to nothing yet, link to it (plan C6).
      await linkPendingActivities(tx, { ctx, projectId, allocationIds: [row!.id], label, audit: this.audit });
      return row!;
    });
  }

  /**
   * Spreads the item's unallocated quantity over all locations of one type under a parent.
   * Linear locations are weighted by chainage length; others share equally.
   */
  async distribute(ctx: RequestContext, projectId: string, input: { boqItemId: string; parentNodeId: string; nodeType: string; layer?: string }) {
    const project = await this.access.get(ctx, projectId);
    const item = await this.boq.getItem(ctx, projectId, input.boqItemId);
    const { label } = await projectLabels(this.db, ctx.tenantId, projectId);
    if (!item.isLeaf) throw new BadRequestException(itemRefusal(item, label));
    const parent = await this.db.query.locationNodes.findFirst({
      where: and(eq(locationNodes.id, input.parentNodeId), eq(locationNodes.projectId, projectId), eq(locationNodes.tenantId, ctx.tenantId)),
    });
    if (!parent) throw new NotFoundException("Location not found");
    const targets = await this.db
      .select()
      .from(locationNodes)
      .where(sql`${locationNodes.tenantId} = ${ctx.tenantId} and ${locationNodes.projectId} = ${projectId} and ${locationNodes.nodeType} = ${input.nodeType} and ${locationNodes.path} <@ ${parent.path}::ltree`)
      .orderBy(locationNodes.path);
    if (!targets.length) throw new BadRequestException(`No ${input.nodeType} locations under ${parent.name}`);
    if (input.layer && !getPack(project.vertical).layers.some((l) => l.key === input.layer)) throw new BadRequestException("Unknown layer");

    const allocated = await this.allocatedQuantity(ctx.tenantId, item.id);
    if (item.status === "cancelled") throw new ConflictException(itemRefusal(item, label));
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
      await linkPendingActivities(tx, { ctx, projectId, allocationIds: out.map((o) => o.id), label, audit: this.audit });
      return out;
    });
    return { created: rows.length, quantity: remaining };
  }

  async update(ctx: RequestContext, projectId: string, allocationId: string, input: { quantity: number }) {
    await this.access.get(ctx, projectId);
    const a = await this.get(ctx, projectId, allocationId);
    const item = await this.boq.getItem(ctx, projectId, a.boqItemId);
    await this.ensureRemaining(ctx.tenantId, a.boqItemId, await this.limit(ctx, projectId, item), input.quantity - Number(a.quantity));
    const done = await this.db.execute(sql`select coalesce(sum(quantity), 0)::text as q from progress_entries where allocation_id = ${allocationId} and tenant_id = ${ctx.tenantId}`);
    const belowDone = doneRefusal(String(input.quantity), String(done.rows[0]?.q ?? "0"));
    if (belowDone) throw new ConflictException(belowDone);
    const [row] = await this.db
      .update(allocations)
      .set({ quantity: String(input.quantity) })
      .where(and(eq(allocations.id, allocationId), eq(allocations.tenantId, ctx.tenantId)))
      .returning();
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
    await this.db.delete(allocations).where(and(eq(allocations.id, allocationId), eq(allocations.tenantId, ctx.tenantId)));
    await this.audit.record(ctx, { action: "delete", entityType: "allocation", entityId: allocationId, before: a });
  }

  private async get(ctx: RequestContext, projectId: string, id: string) {
    const a = await this.db.query.allocations.findFirst({ where: and(eq(allocations.id, id), eq(allocations.projectId, projectId), eq(allocations.tenantId, ctx.tenantId)) });
    if (!a) throw new NotFoundException("Allocation not found");
    return a;
  }

  private async validate(ctx: RequestContext, vertical: string, projectId: string, input: AllocationInput) {
    const item = await this.boq.getItem(ctx, projectId, input.boqItemId);
    const { label } = await projectLabels(this.db, ctx.tenantId, projectId);
    const refusal = itemRefusal(item, label);
    if (refusal) throw item.isLeaf ? new ConflictException(refusal) : new BadRequestException(refusal);
    if (!(input.quantity > 0)) throw new BadRequestException("Quantity must be more than zero");
    const node = await this.db.query.locationNodes.findFirst({ where: and(eq(locationNodes.id, input.locationNodeId), eq(locationNodes.projectId, projectId), eq(locationNodes.tenantId, ctx.tenantId)) });
    if (!node) throw new NotFoundException("Location not found");
    const pack = getPack(vertical);
    if (input.layer && !pack.layers.some((l) => l.key === input.layer)) throw new BadRequestException("Unknown layer");
    const range = rangeRefusal({ from: input.fromChainage === undefined ? null : String(input.fromChainage), to: input.toChainage === undefined ? null : String(input.toChainage) }, node, label);
    if (range) throw new BadRequestException(range.message);
    return { item, node };
  }

  /** How much of an item may be placed (allocation-rules.ts assignable). */
  private async limit(ctx: RequestContext, projectId: string, item: { id: string; quantity: string | null }) {
    const pending = (await pendingQuantities(this.db, ctx.tenantId, projectId)).get(item.id);
    return Number(assignable(item.quantity, pending?.increase));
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
