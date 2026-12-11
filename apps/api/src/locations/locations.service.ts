import { BadRequestException, ConflictException, Injectable, NotFoundException } from "@nestjs/common";
import { formatChainage, getPack } from "@pmis/shared";
import { and, asc, eq, sql } from "drizzle-orm";
import { AuditService } from "../common/audit.service";
import { InjectDb, type Db } from "../common/db.module";
import type { RequestContext } from "../common/request-context";
import { childPath, newId } from "../common/tree";
import { alignments, locationNodes } from "../db/schema";
import { ProjectAccessService } from "../projects/project-access.service";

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
}

@Injectable()
export class LocationsService {
  constructor(
    @InjectDb() private readonly db: Db,
    private readonly access: ProjectAccessService,
    private readonly audit: AuditService,
  ) {}

  async list(ctx: RequestContext, projectId: string): Promise<LocationRow[]> {
    await this.access.get(ctx, projectId);
    const res = await this.db.execute(sql`
      select n.id, n.parent_id, n.node_type, n.code, n.name, n.sort, nlevel(n.path) - 1 as depth,
             n.from_chainage, n.to_chainage, n.side,
             (select count(*) from allocations a where a.location_node_id = n.id)::int as allocation_count
      from location_nodes n
      where n.project_id = ${projectId} and n.tenant_id = ${ctx.tenantId}
      order by n.from_chainage nulls first, n.sort, n.code
    `);
    return res.rows.map((r: Record<string, unknown>) => ({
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
    }));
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

    if (typeDef.linear) {
      if (input.fromChainage === undefined || input.toChainage === undefined) throw new BadRequestException("Chainage range is required");
      if (input.toChainage <= input.fromChainage) throw new BadRequestException("End chainage must be greater than start chainage");
      if (parent?.fromChainage != null && parent.toChainage != null) {
        if (input.fromChainage < Number(parent.fromChainage) || input.toChainage > Number(parent.toChainage)) {
          throw new BadRequestException("Chainage range must lie inside the parent's range");
        }
      }
    }

    const id = newId();
    const siblings = await this.db.execute(
      sql`select count(*)::int as n from location_nodes where project_id = ${projectId} and parent_id is not distinct from ${input.parentId ?? null}`,
    );
    const sort = Number(siblings.rows[0]?.n ?? 0) + 1;
    const code = input.code?.trim() || (await this.nextCode(projectId, parent?.code ?? null, typeDef.codePrefix));
    const alignment = typeDef.linear ? await this.db.query.alignments.findFirst({ where: eq(alignments.projectId, projectId) }) : undefined;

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
          fromChainage: input.fromChainage !== undefined ? String(input.fromChainage) : null,
          toChainage: input.toChainage !== undefined ? String(input.toChainage) : null,
          side: typeDef.linear ? input.side ?? "both" : null,
        })
        .returning();
      await this.audit.record(ctx, { action: "create", entityType: "location_node", entityId: id, after: row });
      return row;
    } catch (e) {
      if (String(e).includes("location_nodes_project_code")) throw new ConflictException(`Code "${code}" is already used in this project`);
      throw e;
    }
  }

  async update(ctx: RequestContext, projectId: string, nodeId: string, input: { name?: string; code?: string }) {
    await this.access.get(ctx, projectId);
    const node = await this.getNode(ctx, projectId, nodeId);
    const [row] = await this.db
      .update(locationNodes)
      .set({ ...(input.name ? { name: input.name.trim() } : {}), ...(input.code ? { code: input.code.trim() } : {}) })
      .where(eq(locationNodes.id, nodeId))
      .returning();
    await this.audit.record(ctx, { action: "update", entityType: "location_node", entityId: nodeId, before: node, after: row });
    return row;
  }

  async remove(ctx: RequestContext, projectId: string, nodeId: string) {
    await this.access.get(ctx, projectId);
    const node = await this.getNode(ctx, projectId, nodeId);
    const used = await this.db.execute(sql`
      select count(*)::int as n from allocations a join location_nodes n on n.id = a.location_node_id
      where n.project_id = ${projectId} and n.path <@ ${node.path}::ltree
    `);
    if (Number(used.rows[0]?.n) > 0) throw new ConflictException("This location or one below it has BOQ quantities assigned. Remove those first.");
    await this.db.execute(sql`delete from location_nodes where project_id = ${projectId} and path <@ ${node.path}::ltree`);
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
    const subtree = await this.db.select().from(locationNodes).where(sql`${locationNodes.projectId} = ${projectId} and ${locationNodes.path} <@ ${node.path}::ltree`).orderBy(asc(locationNodes.path));
    const parent = node.parentId ? await this.getNode(ctx, projectId, node.parentId) : null;

    const siblingNames = await this.db.execute(sql`select name, code from location_nodes where project_id = ${projectId} and parent_id is not distinct from ${node.parentId}`);
    const existingCodes = new Set((await this.db.execute(sql`select code from location_nodes where project_id = ${projectId}`)).rows.map((r: Record<string, unknown>) => String(r.code)));
    const numMatch = /^(.*?)(\d+)$/.exec(node.name);
    let maxNum = numMatch ? Number(numMatch[2]) : 0;
    if (numMatch) {
      for (const r of siblingNames.rows as { name: string }[]) {
        const m = new RegExp(`^${numMatch[1]!.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(\\d+)$`).exec(r.name);
        if (m) maxNum = Math.max(maxNum, Number(m[1]));
      }
    }

    const created: string[] = [];
    await this.db.transaction(async (tx) => {
      for (let i = 1; i <= times; i++) {
        const idMap = new Map<string, { id: string; path: string }>();
        const num = maxNum + i;
        const newRootName = numMatch ? `${numMatch[1]}${num}` : `${node.name} (copy ${i})`;
        const rootCodeBase = /\d+$/.test(node.code) ? node.code.replace(/\d+$/, (d) => String(num).padStart(d.length, "0")) : `${node.code}-${i}`;
        for (const n of subtree) {
          const id = newId();
          const parentRef = n.id === node.id ? (parent ? { id: parent.id, path: parent.path } : null) : idMap.get(n.parentId!)!;
          const path = childPath(parentRef?.path, id);
          idMap.set(n.id, { id, path });
          let code = n.id === node.id ? rootCodeBase : n.code.replace(node.code, rootCodeBase);
          while (existingCodes.has(code)) code = `${code}-c`;
          existingCodes.add(code);
          await tx.insert(locationNodes).values({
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
      await this.audit.record(ctx, { action: "duplicate", entityType: "location_node", entityId: nodeId, after: { times, created } }, tx);
    });
    return { created };
  }

  /** Splits a linear node's range into equal child nodes, for example a 12 km package into 4 km stretches. */
  async splitLinear(ctx: RequestContext, projectId: string, nodeId: string, input: { childType: string; lengthM: number }) {
    const project = await this.access.get(ctx, projectId);
    const node = await this.getNode(ctx, projectId, nodeId);
    if (node.fromChainage == null || node.toChainage == null) throw new BadRequestException("This location has no chainage range");
    if (!(input.lengthM > 0)) throw new BadRequestException("Length must be positive");
    const from = Number(node.fromChainage);
    const to = Number(node.toChainage);
    const count = Math.ceil((to - from) / input.lengthM);
    if (count > 200) throw new BadRequestException("That would create more than 200 locations");
    const created = [];
    for (let i = 0; i < count; i++) {
      const a = from + i * input.lengthM;
      const b = Math.min(to, a + input.lengthM);
      created.push(
        await this.create(ctx, project.id, {
          parentId: node.id,
          nodeType: input.childType,
          name: `${formatChainage(a)} to ${formatChainage(b)}`,
          fromChainage: a,
          toChainage: b,
          side: node.side ?? "both",
        }),
      );
    }
    return { created: created.map((c) => c!.id) };
  }

  async getNode(ctx: RequestContext, projectId: string, nodeId: string) {
    const node = await this.db.query.locationNodes.findFirst({
      where: and(eq(locationNodes.id, nodeId), eq(locationNodes.projectId, projectId), eq(locationNodes.tenantId, ctx.tenantId)),
    });
    if (!node) throw new NotFoundException("Location not found");
    return node;
  }

  private async nextCode(projectId: string, parentCode: string | null, prefix: string) {
    const res = await this.db.execute(sql`select code from location_nodes where project_id = ${projectId}`);
    const codes = new Set(res.rows.map((r: Record<string, unknown>) => String(r.code)));
    for (let i = 1; ; i++) {
      const c = parentCode ? `${parentCode}-${prefix}${i}` : `${prefix}${i}`;
      if (!codes.has(c)) return c;
    }
  }
}
