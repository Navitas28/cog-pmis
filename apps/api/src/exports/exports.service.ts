import { Injectable } from "@nestjs/common";
import { ENTITY_DEFINITIONS, type EntityDefinition, type EntityKey, exportFields, getPack, PARTY_ROLES } from "@pmis/shared";
import { z } from "zod";
import { AllocationsService } from "../boq/allocations.service";
import { BoqService } from "../boq/boq.service";
import { BOQ_ITEM_GAP_RULES } from "../boq/item-gaps";
import { AuditService } from "../common/audit.service";
import { InjectDb, type Db } from "../common/db.module";
import { parseInput } from "../common/errors";
import { projectLabels, tenantLabels } from "../common/labels";
import type { RequestContext } from "../common/request-context";
import { LocationsService } from "../locations/locations.service";
import { ProjectAccessService } from "../projects/project-access.service";
import { ProjectsService } from "../projects/projects.service";
import { ScheduleService } from "../schedule/schedule.service";
import { entityWorkbook, templateWorkbook } from "./entity-workbook";

/**
 * Filters of the entity's screen, as query parameters. `search` matches the definition's search fields; `gap` keeps
 * the rows a gap rule counts, the screen's fix-link filter (ADR 0026), by the rule marks of the list rows.
 */
const search = z.string().trim().max(200).optional();
const FILTERS = {
  boq_item: z.object({ search, gap: z.enum(BOQ_ITEM_GAP_RULES).optional() }),
  allocation: z.object({ search, boqItemId: z.string().uuid().optional(), locationNodeId: z.string().uuid().optional() }),
  activity: z.object({ search, critical: z.enum(["true", "false"]).optional(), gap: z.literal("activity_pending_link").optional() }),
  location_node: z.object({ search, nodeType: z.string().max(60).optional(), gap: z.literal("location_no_allocations").optional() }),
  party: z.object({ search, role: z.enum(PARTY_ROLES).optional() }),
} satisfies Record<EntityKey, z.ZodType>;
type Filters<K extends EntityKey> = z.infer<(typeof FILTERS)[K]>;

type Row = Record<string, unknown>;

export interface ExcelFile {
  file: Buffer;
  fileName: string;
}

const safeName = (name: string) => name.replace(/[^\w.-]+/g, "_");

/**
 * Metadata-driven Excel export (domain model 20.3, ADR 0021): any entity with a definition, with the filters of its
 * screen, only the columns the caller's role sees, recorded in the audit trail. Rows come from the same service as
 * the screen's list, so a file never shows what the screen would not.
 */
@Injectable()
export class ExportsService {
  constructor(
    @InjectDb() private readonly db: Db,
    private readonly access: ProjectAccessService,
    private readonly audit: AuditService,
    private readonly boq: BoqService,
    private readonly allocations: AllocationsService,
    private readonly schedule: ScheduleService,
    private readonly locations: LocationsService,
    private readonly projects: ProjectsService,
  ) {}

  /** Exports a project entity. */
  async exportProject(ctx: RequestContext, entity: Exclude<EntityKey, "party">, projectId: string, query: unknown): Promise<ExcelFile> {
    const project = await this.access.get(ctx, projectId);
    const def = ENTITY_DEFINITIONS[entity];
    const filters = parseInput(FILTERS[entity] as z.ZodType<Filters<typeof entity>>, query);
    const gap = "gap" in filters ? filters.gap : undefined;
    const listed = await this.projectRows(ctx, entity, projectId, filters);
    const rows = searched(def, gap ? listed.filter((r) => (r.gaps as string[]).includes(gap)) : listed, filters.search);
    const L = await projectLabels(this.db, ctx.tenantId, projectId);
    const fileName = safeName(`${project.code}-${def.fileName}.xlsx`);
    const file = await entityWorkbook(def, rows, { label: L.label, visible: ctx.access.fields });
    await this.record(ctx, def, projectId, { fileName, filters, rows: rows.length });
    return { file, fileName };
  }

  /** Exports a tenant entity (parties). */
  async exportTenant(ctx: RequestContext, entity: "party", query: unknown): Promise<ExcelFile> {
    const def = ENTITY_DEFINITIONS[entity];
    const filters = parseInput(FILTERS.party, query);
    const rows = searched(def, (await this.projects.parties(ctx, filters.role)) as Row[], filters.search);
    const L = await tenantLabels(this.db, ctx.tenantId);
    const fileName = safeName(`${L.tenantCode}-${def.fileName}.xlsx`);
    const file = await entityWorkbook(def, rows, { label: L.label, visible: ctx.access.fields });
    await this.record(ctx, def, null, { fileName, filters, rows: rows.length });
    return { file, fileName };
  }

  /** An import template for a project entity: headers the role may fill, guidance, allowed values of the project's vertical. */
  async projectTemplate(ctx: RequestContext, entity: Exclude<EntityKey, "party">, projectId: string): Promise<ExcelFile> {
    const project = await this.access.get(ctx, projectId);
    const def = ENTITY_DEFINITIONS[entity];
    const L = await projectLabels(this.db, ctx.tenantId, projectId);
    const file = await templateWorkbook(def, { label: L.label, visible: ctx.access.fields, pack: getPack(project.vertical) });
    return { file, fileName: safeName(`${project.code}-${def.fileName}-template.xlsx`) };
  }

  async tenantTemplate(ctx: RequestContext, entity: "party"): Promise<ExcelFile> {
    const def = ENTITY_DEFINITIONS[entity];
    const L = await tenantLabels(this.db, ctx.tenantId);
    const file = await templateWorkbook(def, { label: L.label, visible: ctx.access.fields });
    return { file, fileName: safeName(`${L.tenantCode}-${def.fileName}-template.xlsx`) };
  }

  private async record(ctx: RequestContext, def: EntityDefinition, projectId: string | null, info: { fileName: string; filters: Row; rows: number }) {
    const columns = exportFields(def, ctx.access.fields).map((f) => f.key);
    const filters = Object.fromEntries(Object.entries(info.filters).filter(([, v]) => v !== undefined && v !== ""));
    await this.audit.record(ctx, { action: "export", entityType: def.key, entityId: projectId, after: { fileName: info.fileName, filters, rows: info.rows, columns } });
  }

  private async projectRows(ctx: RequestContext, entity: Exclude<EntityKey, "party">, projectId: string, filters: Filters<typeof entity>): Promise<Row[]> {
    switch (entity) {
      case "boq_item":
        return (await this.boq.list(ctx, projectId)) as unknown as Row[];
      case "allocation": {
        const f = filters as Filters<"allocation">;
        return (await this.allocations.list(ctx, projectId, { boqItemId: f.boqItemId, locationNodeId: f.locationNodeId })) as Row[];
      }
      case "activity": {
        const f = filters as Filters<"activity">;
        const rows = (await this.schedule.list(ctx, projectId)).map((a) => ({ ...a, isLeaf: !a.isSummary, predecessors: a.predecessors.join(", ") }));
        // The screen's critical filter shows critical tasks, without their summaries.
        return f.critical === "true" ? rows.filter((a) => a.critical && !a.isSummary) : rows;
      }
      case "location_node": {
        const f = filters as Filters<"location_node">;
        const rows = inOutline(await this.locations.list(ctx, projectId));
        return (f.nodeType ? rows.filter((r) => r.nodeType === f.nodeType) : rows) as unknown as Row[];
      }
    }
  }
}

/** Location nodes in outline order (parents before their children), with their parent's code and whether they are leaves. */
function inOutline<T extends { id: string; parentId: string | null; code: string }>(nodes: T[]): (T & { parentCode: string | null; isLeaf: boolean })[] {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const children = new Map<string | null, T[]>();
  for (const n of nodes) {
    const parent = n.parentId && byId.has(n.parentId) ? n.parentId : null;
    children.set(parent, [...(children.get(parent) ?? []), n]);
  }
  const out: (T & { parentCode: string | null; isLeaf: boolean })[] = [];
  const walk = (parent: string | null) => {
    for (const n of children.get(parent) ?? []) {
      out.push({ ...n, parentCode: n.parentId ? (byId.get(n.parentId)?.code ?? null) : null, isLeaf: !children.has(n.id) });
      walk(n.id);
    }
  };
  walk(null);
  return out;
}

/** Rows whose search fields contain the text, case-insensitively. */
function searched(def: EntityDefinition, rows: Row[], text: string | undefined): Row[] {
  const q = text?.trim().toLowerCase();
  if (!q) return rows;
  return rows.filter((r) => def.search.some((k) => String(r[k] ?? "").toLowerCase().includes(q)));
}
