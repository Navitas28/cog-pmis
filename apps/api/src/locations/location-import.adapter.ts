import { Injectable } from "@nestjs/common";
import { decimal } from "@pmis/shared";
import { and, asc, eq, inArray, sql } from "drizzle-orm";
import { childPath, newId } from "../common/tree";
import { alignments, locationNodes } from "../db/schema";
import { type BatchRecords, type DbOrTx, type ExistingRecord, type ImportAdapter, type ImportScope, type PlannedRow, RegisterImportAdapter, type Tx } from "../imports/adapter";
import { uuidArray } from "../imports/sql";
import { projectAlignment } from "../spatial/project-alignment";
import { SpaceModelService } from "../space/model.service";

/** A node as the rules see it: the record, or the record with the row's changes. */
interface NodeState {
  id: string | null;
  code: string;
  nodeType: string;
  parentCode: string | null;
  fromChainage: string | null;
  toChainage: string | null;
  side: string | null;
  /** The planned row that creates or changes it. */
  row: PlannedRow | null;
}

const keyOf = (code: unknown) => String(code ?? "").trim().toLowerCase();
const text = (v: unknown) => (v === null || v === undefined || v === "" ? null : String(v));

/** Plain columns an import writes, by definition key. Parent and custom fields are handled apart. */
const PLAIN = ["code", "name", "nodeType", "fromChainage", "toChainage", "side"] as const;

/**
 * Imports location nodes (domain model 8) of a project, matched by code (ADR 0021). Parents are named by code and may
 * be rows of the same file; a re-import can rename, retype or move a node (its whole subtree moves with it), within
 * the rules of the project's vertical pack.
 */
@Injectable()
@RegisterImportAdapter()
export class LocationImportAdapter implements ImportAdapter {
  readonly entity = "location_node" as const;

  constructor(private readonly models: SpaceModelService) {}

  async load(scope: ImportScope, db: DbOrTx): Promise<ExistingRecord[]> {
    const custom = scope.definition.fields.filter((f) => f.custom);
    const res = await db.execute(sql`
      select n.id, n.code, n.name, n.node_type, p.code as parent_code, n.from_chainage, n.to_chainage, n.side, n.attrs
      from location_nodes n left join location_nodes p on p.id = n.parent_id and p.tenant_id = n.tenant_id
      where n.tenant_id = ${scope.ctx.tenantId} and n.project_id = ${scope.project!.id}
    `);
    return (res.rows as Record<string, unknown>[]).map((r) => ({
      id: String(r.id),
      values: {
        code: String(r.code),
        name: String(r.name),
        nodeType: String(r.node_type),
        parentCode: text(r.parent_code),
        fromChainage: r.from_chainage === null ? null : decimal.norm(String(r.from_chainage)),
        toChainage: r.to_chainage === null ? null : decimal.norm(String(r.to_chainage)),
        side: text(r.side),
        ...Object.fromEntries(custom.map((f) => [f.key, (r.attrs as Record<string, unknown>)?.[f.key.slice("custom.".length)] ?? null])),
      },
    }));
  }

  /**
   * The pack's rules on the tree as it would be after the import: a parent exists (in the project or the file), no
   * node sits under itself, every type fits under its parent's type (and a node's existing children under its new
   * type), linear nodes have a chainage range inside their parent's, a package may have one and a structure a single
   * point. A failed row is not imported, so the rules run again without it until no further row fails.
   */
  check(scope: ImportScope, rows: PlannedRow[], existing: ExistingRecord[]): void {
    const pack = scope.pack!;
    const types = new Map(pack.nodeTypes.map((t) => [t.key, t]));
    const typeLabel = (k: string) => scope.label(k, "one");
    const chainage = scope.label("chainage", "one").toLowerCase();
    const base = new Map<string, NodeState>();
    for (const e of existing) base.set(keyOf(e.values.code), { id: e.id, code: String(e.values.code), nodeType: String(e.values.nodeType), parentCode: text(e.values.parentCode), fromChainage: text(e.values.fromChainage), toChainage: text(e.values.toChainage), side: text(e.values.side), row: null });
    const fail = (row: PlannedRow, field: string, message: string) => row.issues.push({ field, column: null, message });

    for (;;) {
      const live = rows.filter((r) => !r.issues.length && r.action !== "skip");
      const state = new Map(base);
      const byId = new Map(existing.map((e) => [e.id, keyOf(e.values.code)]));
      for (const r of live) {
        const before = r.recordId ? state.get(byId.get(r.recordId)!) : undefined;
        if (before) state.delete(keyOf(before.code));
        const v = { ...(before ?? {}), ...r.row } as Record<string, unknown>;
        state.set(keyOf(v.code), { id: r.recordId, code: String(v.code), nodeType: String(v.nodeType), parentCode: text(v.parentCode), fromChainage: text(v.fromChainage), toChainage: text(v.toChainage), side: text(v.side), row: r });
      }
      const children = new Map<string, NodeState[]>();
      for (const n of state.values()) if (n.parentCode) children.set(keyOf(n.parentCode), [...(children.get(keyOf(n.parentCode)) ?? []), n]);

      let failed = false;
      for (const r of live) {
        const node = state.get(keyOf(r.row.code ?? r.existing?.code));
        if (!node) continue;
        const type = types.get(node.nodeType);
        const parent = node.parentCode ? state.get(keyOf(node.parentCode)) : undefined;
        if (node.parentCode && !parent) fail(r, "parentCode", `Parent code ${node.parentCode} is neither in the ${scope.label("project", "one").toLowerCase()} nor a row of this file that can be imported.`);
        else if (parent) {
          // Walk up from the parent: meeting the node again means it would sit under itself.
          let up: NodeState | undefined = parent;
          for (let i = 0; up && i < 10_000; i++) {
            if (keyOf(up.code) === keyOf(node.code)) {
              fail(r, "parentCode", `${node.code} cannot be placed under itself or a ${scope.label("location", "one").toLowerCase()} below it.`);
              break;
            }
            up = up.parentCode ? state.get(keyOf(up.parentCode)) : undefined;
          }
          if (!r.issues.length && !types.get(parent.nodeType)?.children.includes(node.nodeType)) fail(r, "nodeType", `A ${typeLabel(node.nodeType)} cannot be placed under a ${typeLabel(parent.nodeType)}.`);
        } else if (node.nodeType !== pack.rootNodeType) fail(r, "parentCode", `A top-level ${scope.label("location", "one").toLowerCase()} must be a ${typeLabel(pack.rootNodeType)}; give a parent code.`);

        for (const child of children.get(keyOf(node.code)) ?? []) {
          if (!child.row && !type?.children.includes(child.nodeType)) fail(r, "nodeType", `${child.code} below it is a ${typeLabel(child.nodeType)}, which cannot be placed under a ${typeLabel(node.nodeType)}.`);
        }
        if (type?.linear) {
          if (node.fromChainage === null || node.toChainage === null) fail(r, node.fromChainage === null ? "fromChainage" : "toChainage", `A ${typeLabel(node.nodeType)} needs a ${chainage} range.`);
          else if (decimal.cmp(node.toChainage, node.fromChainage) <= 0) fail(r, "toChainage", `The end ${chainage} must be greater than the start ${chainage}.`);
          else if (parent?.fromChainage && parent.toChainage && (decimal.cmp(node.fromChainage, parent.fromChainage) < 0 || decimal.cmp(node.toChainage, parent.toChainage) > 0)) {
            fail(r, "fromChainage", `The ${chainage} range must lie inside ${parent.code}'s range.`);
          }
        } else if (type?.chainage && (node.fromChainage !== null || node.toChainage !== null)) {
          // A package may have a range, a structure sits at one point (NodeTypeDef.chainage).
          if (node.fromChainage === null || node.toChainage === null) fail(r, node.fromChainage === null ? "fromChainage" : "toChainage", `Give both the start and the end ${chainage}.`);
          else if (type.chainage === "point" && decimal.cmp(node.toChainage, node.fromChainage) !== 0) fail(r, "toChainage", `A ${typeLabel(node.nodeType)} sits at one ${chainage}: give the same start and end.`);
          else if (type.chainage === "range" && decimal.cmp(node.toChainage, node.fromChainage) <= 0) fail(r, "toChainage", `The end ${chainage} must be greater than the start ${chainage}.`);
          else if (parent?.fromChainage && parent.toChainage && (decimal.cmp(node.fromChainage, parent.fromChainage) < 0 || decimal.cmp(node.toChainage, parent.toChainage) > 0)) {
            fail(r, "fromChainage", `The ${chainage} range must lie inside ${parent.code}'s range.`);
          }
        } else if (node.fromChainage !== null || node.toChainage !== null || node.side !== null) {
          const field = node.fromChainage !== null ? "fromChainage" : node.toChainage !== null ? "toChainage" : "side";
          fail(r, field, `A ${typeLabel(node.nodeType)} has no ${chainage} range or side.`);
        }
        if (r.issues.length) failed = true;
      }
      if (!failed) break;
    }
  }

  async apply(scope: ImportScope, tx: Tx, rows: PlannedRow[]): Promise<void> {
    const projectId = scope.project!.id;
    const tenantId = scope.ctx.tenantId;
    const types = new Map(scope.pack!.nodeTypes.map((t) => [t.key, t]));
    const alignment = await tx.execute(sql`select a.id from ${projectAlignment(projectId, tenantId)} a`);
    const alignmentId = (alignment.rows[0] as { id: string } | undefined)?.id ?? null;
    let nodes = await this.paths(tx, scope);
    const sorts = new Map<string, number>();
    const nextSort = async (parentId: string | null) => {
      const k = parentId ?? "";
      if (!sorts.has(k)) {
        const res = await tx.execute(sql`select coalesce(max(sort), 0)::int as n from location_nodes where project_id = ${projectId} and tenant_id = ${tenantId} and parent_id is not distinct from ${parentId}`);
        sorts.set(k, Number((res.rows[0] as { n: number }).n));
      }
      sorts.set(k, sorts.get(k)! + 1);
      return sorts.get(k)!;
    };

    // Parents before children: a row waits until the node it names as parent exists.
    const pending = [...rows];
    while (pending.length) {
      const i = pending.findIndex((r) => {
        const parentCode = "parentCode" in r.row ? text(r.row.parentCode) : text(r.existing?.parentCode);
        return !parentCode || nodes.has(keyOf(parentCode)) || !pending.some((p) => p !== r && keyOf(p.row.code ?? p.existing?.code) === keyOf(parentCode));
      });
      const r = pending.splice(i < 0 ? 0 : i, 1)[0]!;
      const v = r.values;
      if (r.action === "create") {
        const parent = text(v.parentCode) ? nodes.get(keyOf(v.parentCode))! : null;
        const id = newId();
        // A node along the chainage (linear, or a package or structure given a chainage) joins the alignment.
        const placed = !!types.get(String(v.nodeType))?.linear || text(v.fromChainage) !== null;
        await tx.insert(locationNodes).values({
          id,
          tenantId,
          projectId,
          parentId: parent?.id ?? null,
          nodeType: String(v.nodeType),
          code: String(v.code),
          name: String(v.name),
          path: childPath(parent?.path, id),
          sort: await nextSort(parent?.id ?? null),
          alignmentId: placed ? alignmentId : null,
          fromChainage: text(v.fromChainage),
          toChainage: text(v.toChainage),
          side: placed ? (text(v.side) ?? "both") : null,
          attrs: customAttrs(v, {}),
        });
        r.recordId = id;
        nodes.set(keyOf(v.code), { id, path: childPath(parent?.path, id) });
      } else {
        await this.write(tx, scope, r.recordId!, v);
        if ("parentCode" in v || "code" in v) nodes = await this.paths(tx, scope);
      }
    }
  }

  /** A created node is used once quantities are assigned to it, observations or photos are placed on it, or a node was added below it. */
  async usage(scope: ImportScope, tx: Tx, records: BatchRecords): Promise<string | null> {
    if (!records.created.length) return null;
    const ids = uuidArray(records.created);
    const res = await tx.execute(sql`
      select n.code,
        exists (select 1 from allocations a where a.location_node_id = n.id and a.tenant_id = n.tenant_id) as allocated,
        exists (select 1 from observations o where o.location_node_id = n.id and o.tenant_id = n.tenant_id) as observed,
        exists (select 1 from snags s where s.location_node_id = n.id and s.tenant_id = n.tenant_id) as snagged,
        exists (select 1 from media_links l where l.entity_type = 'location_node' and l.entity_id = n.id and l.tenant_id = n.tenant_id) as photographed,
        exists (select 1 from location_nodes c where c.parent_id = n.id and c.tenant_id = n.tenant_id and c.id <> all(${ids})) as parent
      from location_nodes n
      where n.tenant_id = ${scope.ctx.tenantId} and n.project_id = ${scope.project!.id} and n.id = any(${ids})
      order by n.code
    `);
    const location = scope.label("location", "one");
    for (const r of res.rows as { code: string; allocated: boolean; observed: boolean; snagged: boolean; photographed: boolean; parent: boolean }[]) {
      if (r.allocated) return `${location} ${r.code} has ${scope.label("boq", "one")} quantities assigned.`;
      if (r.observed) return `${location} ${r.code} has ${scope.label("observation", "many").toLowerCase()} placed on it.`;
      if (r.snagged) return `${location} ${r.code} has ${scope.label("snag", "many").toLowerCase()}.`;
      if (r.photographed) return `${location} ${r.code} has photos.`;
      if (r.parent) return `${location} ${r.code} has ${scope.label("location", "many").toLowerCase()} added below it after the import.`;
    }
    return null;
  }

  async revert(scope: ImportScope, tx: Tx, records: BatchRecords): Promise<void> {
    // Deleting or moving buildings can move the 3D origin.
    await this.models.keepingPlans(scope.ctx, tx, scope.project!.id, () => this.undo(scope, tx, records));
  }

  private async undo(scope: ImportScope, tx: Tx, records: BatchRecords): Promise<void> {
    // Restore first, so a node the import moved under a created one is back in place before that one goes. Codes
    // and other fields come back before any move, so a parent renamed by the same batch is found by its old code.
    for (const u of records.updated) {
      const { parentCode: _parentCode, ...rest } = u.before;
      await this.write(tx, scope, u.id, rest);
    }
    for (const u of records.updated) if ("parentCode" in u.before) await this.write(tx, scope, u.id, { parentCode: u.before.parentCode });
    if (records.created.length) {
      await tx.delete(locationNodes).where(and(eq(locationNodes.tenantId, scope.ctx.tenantId), eq(locationNodes.projectId, scope.project!.id), inArray(locationNodes.id, records.created)));
    }
  }

  /** Code to id and path of every node of the project. */
  private async paths(tx: Tx, scope: ImportScope) {
    const rows = await tx
      .select({ id: locationNodes.id, code: locationNodes.code, path: locationNodes.path })
      .from(locationNodes)
      .where(and(eq(locationNodes.tenantId, scope.ctx.tenantId), eq(locationNodes.projectId, scope.project!.id)));
    return new Map(rows.map((r) => [keyOf(r.code), { id: r.id, path: r.path }]));
  }

  /** Writes changed fields of a node; a new parent moves the node with its whole subtree. */
  private async write(tx: Tx, scope: ImportScope, id: string, values: Record<string, unknown>) {
    const tenantId = scope.ctx.tenantId;
    const projectId = scope.project!.id;
    const where = and(eq(locationNodes.id, id), eq(locationNodes.tenantId, tenantId), eq(locationNodes.projectId, projectId));
    const set: Partial<typeof locationNodes.$inferInsert> = {};
    for (const k of PLAIN) if (k in values) (set as Record<string, unknown>)[k] = k === "code" || k === "name" || k === "nodeType" ? String(values[k]) : text(values[k]);
    if (Object.keys(values).some((k) => k.startsWith("custom."))) {
      const [node] = await tx.select({ attrs: locationNodes.attrs }).from(locationNodes).where(where);
      set.attrs = customAttrs(values, node?.attrs ?? {});
    }
    // A node retyped to or from a linear type joins or leaves the project's alignment.
    if ("nodeType" in values) {
      const linear = !!scope.pack!.nodeTypes.find((t) => t.key === values.nodeType)?.linear;
      const [alignment] = linear ? await tx.select({ id: alignments.id }).from(alignments).where(and(eq(alignments.projectId, projectId), eq(alignments.tenantId, tenantId))).orderBy(asc(alignments.name)).limit(1) : [];
      set.alignmentId = alignment?.id ?? null;
    }
    if (Object.keys(set).length) await tx.update(locationNodes).set(set).where(where);
    if (!("parentCode" in values)) return;
    const [node] = await tx.select({ path: locationNodes.path }).from(locationNodes).where(where);
    const parentCode = text(values.parentCode);
    const parent = parentCode
      ? (await tx.select({ id: locationNodes.id, path: locationNodes.path }).from(locationNodes).where(and(eq(locationNodes.tenantId, tenantId), eq(locationNodes.projectId, projectId), sql`lower(${locationNodes.code}) = lower(${parentCode})`)))[0]
      : null;
    if (parentCode && !parent) throw new Error(`Parent ${parentCode} of a moved location is missing`);
    const path = childPath(parent?.path, id);
    await tx.update(locationNodes).set({ parentId: parent?.id ?? null }).where(where);
    await tx.execute(sql`
      update location_nodes
      set path = case when path = ${node!.path}::ltree then ${path}::ltree else ${path}::ltree || subpath(path, nlevel(${node!.path}::ltree)) end
      where tenant_id = ${tenantId} and project_id = ${projectId} and path <@ ${node!.path}::ltree
    `);
  }
}

/** The attrs column with the row's custom fields ("custom.<key>") written into it. */
function customAttrs(values: Record<string, unknown>, attrs: Record<string, unknown>): Record<string, unknown> {
  const out = { ...attrs };
  for (const [k, v] of Object.entries(values)) if (k.startsWith("custom.")) out[k.slice("custom.".length)] = v;
  return out;
}
