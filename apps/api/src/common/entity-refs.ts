import { Injectable, NotFoundException } from "@nestjs/common";
import { type Action, ADMIN_ROLE, APPROVAL_TASK_ENTITY, ENTITY_TYPES, type EntityType, type ModuleKey } from "@pmis/shared";
import { type SQL, sql } from "drizzle-orm";
import { InjectDb, type Db } from "./db.module";
import { isUuid } from "./ids";

type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];

/** A record of a project that comments and tasks point at. */
export interface EntityRef {
  type: EntityType;
  id: string;
  projectId: string;
  /** How people know it, for example "2.4 PCC 1:4:8" for a BOQ item. */
  name: string;
}

/**
 * Per record type: a query of id, project_id and name for the tenant's records among `ids`.
 * Names are codes and names people know the record by; label words are added by whoever shows them.
 */
const SOURCES: Record<EntityType | typeof APPROVAL_TASK_ENTITY, (tenantId: string, ids: SQL) => SQL> = {
  project: (t, ids) => sql`select p.id, p.id as project_id, p.code || ' ' || p.name as name from projects p where p.tenant_id = ${t} and p.id in ${ids}`,
  location: (t, ids) => sql`select l.id, l.project_id, l.name from location_nodes l where l.tenant_id = ${t} and l.id in ${ids}`,
  boq_item: (t, ids) => sql`select b.id, b.project_id, b.code || ' ' || b.name as name from boq_items b where b.tenant_id = ${t} and b.id in ${ids}`,
  allocation: (t, ids) => sql`
    select a.id, a.project_id, b.code || ' at ' || l.name as name
    from allocations a join boq_items b on b.id = a.boq_item_id and b.tenant_id = a.tenant_id join location_nodes l on l.id = a.location_node_id and l.tenant_id = a.tenant_id
    where a.tenant_id = ${t} and a.id in ${ids}`,
  variation: (t, ids) => sql`select v.id, v.project_id, 'V-' || lpad(v.number::text, 3, '0') || ' ' || v.title as name from variations v where v.tenant_id = ${t} and v.id in ${ids}`,
  activity: (t, ids) => sql`select a.id, a.project_id, coalesce(nullif(a.source_fields->>'wbsCode', ''), a.wbs) || ' ' || a.name as name from activities a where a.tenant_id = ${t} and a.id in ${ids}`,
  measurement: (t, ids) => sql`select m.id, m.project_id, 'M-' || lpad(m.number::text, 3, '0') as name from measurements m where m.tenant_id = ${t} and m.id in ${ids}`,
  running_bill: (t, ids) => sql`select r.id, r.project_id, 'No. ' || r.number as name from running_bills r where r.tenant_id = ${t} and r.id in ${ids}`,
  period: (t, ids) => sql`
    select p.id, p.project_id, to_char(p.start_date, 'DD Mon YYYY') || ' to ' || to_char(p.end_date, 'DD Mon YYYY') as name
    from periods p where p.tenant_id = ${t} and p.id in ${ids}`,
  purchase_request: (t, ids) => sql`select r.id, r.project_id, 'PR-' || lpad(r.number::text, 3, '0') || ' ' || r.name as name from purchase_requests r where r.tenant_id = ${t} and r.id in ${ids}`,
  vendor_proposal: (t, ids) => sql`select r.id, r.project_id, 'VP-' || lpad(r.number::text, 3, '0') || ' ' || r.title as name from vendor_proposals r where r.tenant_id = ${t} and r.id in ${ids}`,
  vendor_order: (t, ids) => sql`select r.id, r.project_id, 'PO-' || lpad(r.number::text, 3, '0') as name from vendor_orders r where r.tenant_id = ${t} and r.id in ${ids}`,
  vendor_invoice: (t, ids) => sql`select r.id, r.project_id, 'VI-' || lpad(r.number::text, 3, '0') || ' ' || r.vendor_invoice_number as name from vendor_invoices r where r.tenant_id = ${t} and r.id in ${ids}`,
  vendor_payment: (t, ids) => sql`select r.id, r.project_id, 'VPAY-' || lpad(r.number::text, 3, '0') as name from vendor_payments r where r.tenant_id = ${t} and r.id in ${ids}`,
  expense: (t, ids) => sql`select r.id, r.project_id, 'EX-' || lpad(r.number::text, 3, '0') || ' ' || r.description as name from expenses r where r.tenant_id = ${t} and r.id in ${ids}`,
  client_proposal: (t, ids) => sql`select r.id, r.project_id, 'CP-' || lpad(r.number::text, 3, '0') || ' ' || r.title as name from client_proposals r where r.tenant_id = ${t} and r.id in ${ids}`,
  client_order: (t, ids) => sql`select r.id, r.project_id, 'CO-' || lpad(r.number::text, 3, '0') || ' ' || r.reference as name from client_orders r where r.tenant_id = ${t} and r.id in ${ids}`,
  client_invoice: (t, ids) => sql`select r.id, r.project_id, 'CI-' || lpad(r.number::text, 3, '0') as name from client_invoices r where r.tenant_id = ${t} and r.id in ${ids}`,
  snag: (t, ids) => sql`select s.id, s.project_id, 'SNG-' || lpad(s.number::text, 3, '0') || ' ' || s.title as name from snags s where s.tenant_id = ${t} and s.id in ${ids}`,
  design_file: (t, ids) => sql`select f.id, f.project_id, 'DSG-' || lpad(f.number::text, 3, '0') || ' ' || f.name as name from design_files f where f.tenant_id = ${t} and f.id in ${ids}`,
  task: (t, ids) => sql`select k.id, k.project_id, k.title as name from tasks k where k.tenant_id = ${t} and k.id in ${ids}`,
  [APPROVAL_TASK_ENTITY]: (t, ids) => sql`select r.id, r.project_id, r.title as name from approval_requests r where r.tenant_id = ${t} and r.id in ${ids}`,
};

const idList = (ids: string[]) => sql`(${sql.join(
  ids.map((i) => sql`${i}::uuid`),
  sql`, `,
)})`;

/**
 * The records comments and tasks can be about (ENTITY_TYPES in @pmis/shared, ADR 0022): finding one in a tenant, naming
 * them, and who may see them.
 */
@Injectable()
export class EntityRefs {
  constructor(@InjectDb() private readonly db: Db) {}

  /** A record of the tenant, of `projectId` when given; 404 when there is none. */
  async get(tenantId: string, type: EntityType, id: string, projectId?: string, db: Db | Tx = this.db): Promise<EntityRef> {
    const what = `${type.replace(/_/g, " ")} not found`;
    const notFound = new NotFoundException(what.charAt(0).toUpperCase() + what.slice(1));
    if (!isUuid(id)) throw notFound;
    const res = await db.execute(SOURCES[type](tenantId, idList([id])));
    const row = res.rows[0] as { id: string; project_id: string; name: string } | undefined;
    if (!row || (projectId && row.project_id !== projectId)) throw notFound;
    return { type, id: row.id, projectId: row.project_id, name: row.name };
  }

  /** Names of records of the tenant, keyed `type:id`. Unknown types and missing records are left out. */
  async names(tenantId: string, refs: { type: string | null; id: string | null }[], db: Db | Tx = this.db): Promise<Map<string, string>> {
    const byType = new Map<keyof typeof SOURCES, Set<string>>();
    for (const r of refs) {
      if (!r.type || !r.id || !(r.type in SOURCES)) continue;
      const type = r.type as keyof typeof SOURCES;
      if (!byType.has(type)) byType.set(type, new Set());
      byType.get(type)!.add(r.id);
    }
    const out = new Map<string, string>();
    for (const [type, ids] of byType) {
      const res = await db.execute(SOURCES[type](tenantId, idList([...ids])));
      for (const row of res.rows as { id: string; name: string }[]) out.set(`${type}:${row.id}`, row.name);
    }
    return out;
  }

  /**
   * Of `identityIds`, the active members of the tenant who can open the project and view `module` (ADR 0019).
   * The admin role always can, whatever its stored row says.
   */
  async viewers(tenantId: string, projectId: string, module: ModuleKey, identityIds: string[], db: Db | Tx = this.db): Promise<Set<string>> {
    if (!identityIds.length) return new Set();
    const res = await db.execute(sql`
      select i.id from memberships m join identities i on i.id = m.identity_id join roles r on r.tenant_id = m.tenant_id and r.key = m.role
      where m.tenant_id = ${tenantId} and m.active and i.id in ${idList(identityIds)} and ${this.canDo(tenantId, projectId, module, "view")}
    `);
    return new Set((res.rows as { id: string }[]).map((r) => r.id));
  }

  /** Every active member who can open the project and has `action` (view unless said) on `module`, by name: the people who can be mentioned or given a task. */
  async people(tenantId: string, projectId: string, module: ModuleKey, action: Action = "view") {
    const res = await this.db.execute(sql`
      select i.id, i.name, m.role, r.name as role_name from memberships m join identities i on i.id = m.identity_id join roles r on r.tenant_id = m.tenant_id and r.key = m.role
      where m.tenant_id = ${tenantId} and m.active and ${this.canDo(tenantId, projectId, module, action)}
      order by i.name
    `);
    return (res.rows as Record<string, unknown>[]).map((r) => ({ id: String(r.id), name: String(r.name), role: String(r.role), roleName: (r.role_name as string) ?? null }));
  }

  /** On memberships m with roles r: opens the project and has the action on the module. */
  private canDo(tenantId: string, projectId: string, module: ModuleKey, action: Action) {
    return sql`(r.key = ${ADMIN_ROLE} or ((r.all_projects or exists (select 1 from project_members pm where pm.project_id = ${projectId} and pm.membership_id = m.id and pm.tenant_id = ${tenantId}))
      and coalesce(r.permissions -> ${module}, '[]'::jsonb) @> ${JSON.stringify([action])}::jsonb))`;
  }
}

/** Name of a member of the tenant, for text written on their behalf; null when they are not a member. */
export async function memberName(db: Db | Tx, tenantId: string, identityId: string): Promise<string | null> {
  const res = await db.execute(sql`
    select i.name from identities i where i.id = ${identityId} and exists (select 1 from memberships m where m.identity_id = i.id and m.tenant_id = ${tenantId})
  `);
  return (res.rows[0] as { name: string } | undefined)?.name ?? null;
}

/** The module whose view permission opens records of `type`. */
export const moduleOf = (type: EntityType): ModuleKey => ENTITY_TYPES[type].module;
