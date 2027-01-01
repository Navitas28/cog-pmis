import { BadRequestException, ConflictException, Injectable, NotFoundException } from "@nestjs/common";
import { formatChainage, type GapRuleKey, getPack, inSentence } from "@pmis/shared";
import { and, asc, eq, sql } from "drizzle-orm";
import { AuditService } from "../common/audit.service";
import { InjectDb, type Db } from "../common/db.module";
import type { DbOrTx } from "../imports/adapter";
import { projectLabels } from "../common/labels";
import type { RequestContext } from "../common/request-context";
import { childPath, newId } from "../common/tree";
import { alignments, locationNodes } from "../db/schema";
import { SpaceModelService } from "../space/model.service";
import { ProjectAccessService } from "../projects/project-access.service";
import { locationWithoutAllocations } from "./location-gaps";
import { inTreeOrder } from "./tree-order";

export interface LocationRow {
  id: string;
  parentId: string | null;
  nodeType: string;
  code: string;
  name: string;
  sort: number;
  depth: number;
  fromChainage: string | null;
  toChainage: string | null;
  side: string | null;
  allocationCount: number;
  /** The gap rules that count this location (ADR 0026): location_no_allocations, the location page's fix-link filter. */
  gaps: GapRuleKey[];
}

/** Drizzle wraps the database's error, so the broken constraint is on the error's cause. */
const isDuplicateCode = (e: unknown) => {
  const err = e as { code?: string; constraint?: string; cause?: { code?: string; constraint?: string } };
  const pg = err?.cause ?? err;
  return pg?.code === "23505" && pg.constraint === "location_nodes_project_code";
};
const duplicateCode = (code: string) => new ConflictException(`Code "${code}" is already used in this project`);

@Injectable()
export class LocationsService {
  constructor(
    @InjectDb() private readonly db: Db,
    private readonly access: ProjectAccessService,
    private readonly audit: AuditService,
    private readonly models: SpaceModelService,
  ) {}

  async list(ctx: RequestContext, projectId: string): Promise<LocationRow[]> {
    await this.access.get(ctx, projectId);
    const res = await this.db.execute(sql`
      select n.id, n.parent_id, n.node_type, n.code, n.name, n.sort, nlevel(n.path) - 1 as depth,
             n.from_chainage, n.to_chainage, n.side,
             (select count(*) from allocations a where a.location_node_id = n.id and a.tenant_id = n.tenant_id)::int as allocation_count,
             ${locationWithoutAllocations("n")} as no_allocations
      from location_nodes n
      where n.project_id = ${projectId} and n.tenant_id = ${ctx.tenantId}
      order by n.from_chainage nulls first, n.sort, n.code
    `);
    // Depth first, so a flat list indented by depth reads as the tree.
    return inTreeOrder(res.rows.map((r: Record<string, unknown>) => ({
      id: String(r.id),
      parentId: (r.parent_id as string) ?? null,
      nodeType: String(r.node_type),
      code: String(r.code),
      name: String(r.name),
      sort: Number(r.sort),
      depth: Number(r.depth),
      fromChainage: (r.from_chainage as string) ?? null,
      toChainage: (r.to_chainage as string) ?? null,
      side: (r.side as string) ?? null,
      allocationCount: Number(r.allocation_count),
      gaps: r.no_allocations === true ? ["location_no_allocations"] : [],
    })));
  }

  async create(
    ctx: RequestContext,
    projectId: string,
    input: { parentId?: string | null; nodeType: string; name: string; code?: string; fromChainage?: number; toChainage?: number; side?: string },
  ) {
    const project = await this.access.get(ctx, projectId);
    const pack = getPack(project.vertical);
    const typeDef = pack.nodeTypes.find((t) => t.key === input.nodeType);
    if (!typeDef) throw new BadRequestException(`Unknown location type "${input.nodeType}" for this project`);

    let parent: typeof locationNodes.$inferSelect | undefined;
    if (input.parentId) {
      parent = await this.db.query.locationNodes.findFirst({
        where: and(eq(locationNodes.id, input.parentId), eq(locationNodes.projectId, projectId), eq(locationNodes.tenantId, ctx.tenantId)),
      });
      if (!parent) throw new NotFoundException("Parent location not found");
      const parentType = pack.nodeTypes.find((t) => t.key === parent!.nodeType);
      if (!parentType?.children.includes(input.nodeType)) {
        throw new BadRequestException(`A ${input.nodeType} cannot be placed under a ${parent.nodeType}`);
      }
    } else if (input.nodeType !== pack.rootNodeType) {
      throw new BadRequestException(`Top-level locations must be of type "${pack.rootNodeType}"`);
    }

    // Linear types need a chainage range; a package may have one, a structure sits at one point (NodeTypeDef.chainage).
    const hasFrom = input.fromChainage !== undefined;
    const hasTo = input.toChainage !== undefined;
    const placed = hasFrom || hasTo;
    if (typeDef.linear && !placed) throw new BadRequestException("Chainage range is required");
    if (placed) {
      const { label } = await projectLabels(this.db, ctx.tenantId, projectId);
      const chainage = inSentence(label("chainage"));
      const typeLabel = inSentence(label(input.nodeType));
      if (!typeDef.linear && !typeDef.chainage) throw new BadRequestException(`A ${typeLabel} has no ${chainage}`);
      if (!hasFrom || !hasTo) throw new BadRequestException(`Give both the start and the end ${chainage}`);
      if (typeDef.chainage === "point") {
        if (input.toChainage !== input.fromChainage) throw new BadRequestException(`A ${typeLabel} sits at one ${chainage}: give the same start and end`);
      } else if (input.toChainage! <= input.fromChainage!) throw new BadRequestException("End chainage must be greater than start chainage");
      if (parent?.fromChainage != null && parent.toChainage != null) {
        if (input.fromChainage! < Number(parent.fromChainage) || input.toChainage! > Number(parent.toChainage)) {
          throw new BadRequestException("Chainage range must lie inside the parent's range");
        }
      }
    }

    const id = newId();
    const siblings = await this.db.execute(
      sql`select count(*)::int as n from location_nodes where tenant_id = ${ctx.tenantId} and project_id = ${projectId} and parent_id is not distinct from ${input.parentId ?? null}`,
    );
    const sort = Number(siblings.rows[0]?.n ?? 0) + 1;
    const code = input.code?.trim() || (await this.nextCode(ctx, projectId, parent?.code ?? null, typeDef.codePrefix));
    const alignment = placed
      ? await this.db.query.alignments.findFirst({ where: and(eq(alignments.projectId, projectId), eq(alignments.tenantId, ctx.tenantId)), orderBy: asc(alignments.name) })
      : undefined;

    try {
      const [row] = await this.db
        .insert(locationNodes)
        .values({
          id,
          tenantId: ctx.tenantId,
          projectId,
          parentId: parent?.id ?? null,
          nodeType: input.nodeType,
          code,
          name: input.name.trim(),
          path: childPath(parent?.path, id),
          sort,
          alignmentId: alignment?.id ?? null,
          fromChainage: placed ? String(input.fromChainage) : null,
          toChainage: placed ? String(input.toChainage) : null,
          side: placed ? input.side ?? "both" : null,
        })
        .returning();
      await this.audit.record(ctx, { action: "create", entityType: "location_node", entityId: id, after: row });
      return row;
    } catch (e) {
      if (isDuplicateCode(e)) throw duplicateCode(code);
      throw e;
    }
  }

  async update(ctx: RequestContext, projectId: string, nodeId: string, input: { name?: string; code?: string }) {
    await this.access.get(ctx, projectId);
    const node = await this.getNode(ctx, projectId, nodeId);
    const [row] = await this.db
      .update(locationNodes)
      .set({ ...(input.name ? { name: input.name.trim() } : {}), ...(input.code ? { code: input.code.trim() } : {}) })
      .where(and(eq(locationNodes.id, nodeId), eq(locationNodes.projectId, projectId), eq(locationNodes.tenantId, ctx.tenantId)))
      .returning()
      .catch((e: unknown) => {
        if (isDuplicateCode(e)) throw duplicateCode(input.code!.trim());
        throw e;
      });
    await this.audit.record(ctx, { action: "update", entityType: "location_node", entityId: nodeId, before: node, after: row });
    return row;
  }

  async remove(ctx: RequestContext, projectId: string, nodeId: string) {
    await this.access.get(ctx, projectId);
    const node = await this.getNode(ctx, projectId, nodeId);
    const used = await this.db.execute(sql`
      select count(*)::int as n from allocations a join location_nodes n on n.id = a.location_node_id and n.tenant_id = a.tenant_id
      where a.tenant_id = ${ctx.tenantId} and n.project_id = ${projectId} and n.path <@ ${node.path}::ltree
    `);
    if (Number(used.rows[0]?.n) > 0) throw new ConflictException("This location or one below it has BOQ quantities assigned. Remove those first.");
    const snagged = await this.db.execute(sql`
      select count(*)::int as n from snags s join location_nodes n on n.id = s.location_node_id and n.tenant_id = s.tenant_id
      where s.tenant_id = ${ctx.tenantId} and n.project_id = ${projectId} and n.path <@ ${node.path}::ltree
    `);
    if (Number(snagged.rows[0]?.n) > 0) {
      const { label } = await projectLabels(this.db, ctx.tenantId, projectId);
      throw new ConflictException(`This ${label("location").toLowerCase()} or one below it has ${label("snag", "many").toLowerCase()}. Move or delete those first.`);
    }
    // Deleting the first building with an outline can move the 3D origin.
    await this.db.transaction((tx) =>
      this.models.keepingPlans(ctx, tx, projectId, () => tx.execute(sql`delete from location_nodes where tenant_id = ${ctx.tenantId} and project_id = ${projectId} and path <@ ${node.path}::ltree`)),
    );
    await this.audit.record(ctx, { action: "delete", entityType: "location_node", entityId: nodeId, before: node });
  }

  /**
   * Copies a node and its subtree N times as siblings, for typical floors.
   * Names ending in a number continue the sequence (Floor 3 -> Floor 4, Floor 5, ...).
   */
  async duplicate(ctx: RequestContext, projectId: string, nodeId: string, times: number) {
    await this.access.get(ctx, projectId);
    if (!Number.isInteger(times) || times < 1 || times > 100) throw new BadRequestException("Copies must be between 1 and 100");
    const node = await this.getNode(ctx, projectId, nodeId);
    const subtree = await this.db.select().from(locationNodes).where(sql`${locationNodes.tenantId} = ${ctx.tenantId} and ${locationNodes.projectId} = ${projectId} and ${locationNodes.path} <@ ${node.path}::ltree`).orderBy(asc(locationNodes.path));
    const parent = node.parentId ? await this.getNode(ctx, projectId, node.parentId) : null;

    const siblingNames = await this.db.execute(sql`select name, code from location_nodes where tenant_id = ${ctx.tenantId} and project_id = ${projectId} and parent_id is not distinct from ${node.parentId}`);
    const existingCodes = await this.codes(ctx, projectId);
    const numMatch = /^(.*?)(\d+)$/.exec(node.name);
    let maxNum = numMatch ? Number(numMatch[2]) : 0;
    if (numMatch) {
      for (const r of siblingNames.rows as { name: string }[]) {
        const m = new RegExp(`^${numMatch[1]!.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(\\d+)$`).exec(r.name);
        if (m) maxNum = Math.max(maxNum, Number(m[1]));
      }
    }

    // Codes continue their own sequence among the siblings, apart from names: "Floor 0" may well have code F1.
    const codeMatch = /^(.*?)(\d+)$/.exec(node.code);
    let maxCodeNum = codeMatch ? Number(codeMatch[2]) : 0;
    if (codeMatch) {
      for (const r of siblingNames.rows as { code: string }[]) {
        if (!r.code.startsWith(codeMatch[1]!)) continue;
        const rest = r.code.slice(codeMatch[1]!.length);
        if (/^\d+$/.test(rest)) maxCodeNum = Math.max(maxCodeNum, Number(rest));
      }
    }

    const created: string[] = [];
    const rows: (typeof locationNodes.$inferInsert)[] = [];
    for (let i = 1; i <= times; i++) {
      const idMap = new Map<string, { id: string; path: string }>();
      const num = maxNum + i;
      const newRootName = numMatch ? `${numMatch[1]}${num}` : `${node.name} (copy ${i})`;
      const rootCodeBase = codeMatch ? `${codeMatch[1]}${String(maxCodeNum + i).padStart(codeMatch[2]!.length, "0")}` : `${node.code}-${i}`;
      for (const n of subtree) {
        const id = newId();
        const parentRef = n.id === node.id ? (parent ? { id: parent.id, path: parent.path } : null) : idMap.get(n.parentId!)!;
        const path = childPath(parentRef?.path, id);
        idMap.set(n.id, { id, path });
        let code = n.id === node.id ? rootCodeBase : n.code.replace(node.code, rootCodeBase);
        while (existingCodes.has(code)) code = `${code}-c`;
        existingCodes.add(code);
        rows.push({
          id,
          tenantId: ctx.tenantId,
          projectId,
          parentId: parentRef?.id ?? null,
          nodeType: n.nodeType,
          code,
          name: n.id === node.id ? newRootName : n.name,
          path,
          sort: n.id === node.id ? n.sort + i : n.sort,
          alignmentId: n.alignmentId,
          fromChainage: n.fromChainage,
          toChainage: n.toChainage,
          side: n.side,
          attrs: n.attrs,
        });
      }
      created.push(idMap.get(node.id)!.id);
    }
    // One insert per 500 rows keeps this fast on a remote database.
    await this.db.transaction(async (tx) => {
      for (let i = 0; i < rows.length; i += 500) await tx.insert(locationNodes).values(rows.slice(i, i + 500));
      await this.audit.record(ctx, { action: "duplicate", entityType: "location_node", entityId: nodeId, after: { times, created } }, tx);
    });
    return { created };
  }

  /**
   * Splits a node's chainage range into equal child nodes, for example a 12 km package into 4 km stretches. A node
   * that already has children over a range is refused: a second split would lay a second set of stretches over the
   * first, and one chainage would then sit in two locations. Children at a point (structures) do not stand in the way.
   */
  async splitLinear(ctx: RequestContext, projectId: string, nodeId: string, input: { childType: string; lengthM: number }) {
    const project = await this.access.get(ctx, projectId);
    const node = await this.getNode(ctx, projectId, nodeId);
    if (node.fromChainage == null || node.toChainage == null) throw new BadRequestException("This location has no chainage range");
    if (!(input.lengthM > 0)) throw new BadRequestException("Length must be positive");
    const from = Number(node.fromChainage);
    const to = Number(node.toChainage);
    const count = Math.ceil((to - from) / input.lengthM);
    if (count > 200) throw new BadRequestException("That would create more than 200 locations");
    const pack = getPack(project.vertical);
    const parentType = pack.nodeTypes.find((t) => t.key === node.nodeType);
    const childType = pack.nodeTypes.find((t) => t.key === input.childType);
    if (!childType?.linear || !parentType?.children.includes(input.childType)) {
      throw new BadRequestException(`A ${node.nodeType} cannot be split into ${input.childType}`);
    }
    const { label } = await projectLabels(this.db, ctx.tenantId, projectId);
    const rows = await this.db.transaction(async (tx) => {
      // The node locked: two splits sent at once (a double click) cannot both find it without children.
      await tx.execute(sql`select id from location_nodes where id = ${node.id} and tenant_id = ${ctx.tenantId} for update`);
      const ranged = await tx.execute(sql`
        select node_type from location_nodes
        where tenant_id = ${ctx.tenantId} and project_id = ${projectId} and parent_id = ${node.id} and to_chainage > from_chainage
        limit 1
      `);
      const existing = (ranged.rows[0] as { node_type: string } | undefined)?.node_type;
      if (existing) {
        throw new ConflictException(`${node.name} already has ${inSentence(label(existing, "many"))} over its ${inSentence(label("chainage"))}. Delete them first to split it again.`);
      }
      const existingCodes = await this.codes(ctx, projectId, tx);
      const rows: (typeof locationNodes.$inferInsert)[] = [];
      let seq = 1;
      for (let i = 0; i < count; i++) {
        const a = from + i * input.lengthM;
        const b = Math.min(to, a + input.lengthM);
        let code = `${node.code}-${childType.codePrefix}${seq}`;
        while (existingCodes.has(code)) code = `${node.code}-${childType.codePrefix}${++seq}`;
        existingCodes.add(code);
        seq++;
        const id = newId();
        rows.push({
          id,
          tenantId: ctx.tenantId,
          projectId,
          parentId: node.id,
          nodeType: input.childType,
          code,
          name: `${formatChainage(a)} to ${formatChainage(b)}`,
          path: childPath(node.path, id),
          sort: i + 1,
          alignmentId: node.alignmentId,
          fromChainage: String(a),
          toChainage: String(b),
          side: node.side ?? "both",
        });
      }
      await tx.insert(locationNodes).values(rows);
      await this.audit.record(ctx, { action: "split", entityType: "location_node", entityId: nodeId, after: { childType: input.childType, lengthM: input.lengthM, count } }, tx);
      return rows;
    });
    return { created: rows.map((c) => c.id!) };
  }

  async getNode(ctx: RequestContext, projectId: string, nodeId: string) {
    const node = await this.db.query.locationNodes.findFirst({
      where: and(eq(locationNodes.id, nodeId), eq(locationNodes.projectId, projectId), eq(locationNodes.tenantId, ctx.tenantId)),
    });
    if (!node) throw new NotFoundException("Location not found");
    return node;
  }

  /** The codes used in the project. */
  private async codes(ctx: RequestContext, projectId: string, db: DbOrTx = this.db) {
    const res = await db.execute(sql`select code from location_nodes where tenant_id = ${ctx.tenantId} and project_id = ${projectId}`);
    return new Set(res.rows.map((r: Record<string, unknown>) => String(r.code)));
  }

  private async nextCode(ctx: RequestContext, projectId: string, parentCode: string | null, prefix: string) {
    const codes = await this.codes(ctx, projectId);
    for (let i = 1; ; i++) {
      const c = parentCode ? `${parentCode}-${prefix}${i}` : `${prefix}${i}`;
      if (!codes.has(c)) return c;
    }
  }
}
