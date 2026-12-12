import { type Access, ADMIN_ROLE, normalizePermissions, type Permissions, SENSITIVITY_TAGS, type SensitivityTag, SYSTEM_ROLE_KEYS, SYSTEM_ROLES } from "@pmis/shared";
import { sql } from "drizzle-orm";
import type { Db } from "../common/db.module";

export interface RoleRow {
  key: string;
  name: string | null;
  system: boolean;
  allProjects: boolean;
  permissions: Permissions;
  fields: SensitivityTag[];
}

/**
 * What a role allows. The admin role always has every action, field and project, whatever is stored, so modules
 * added later reach admins at once and no one can lock the tenant out of its own settings (ADR 0019).
 */
export function accessOf(role: RoleRow): Access {
  const def = role.key === ADMIN_ROLE ? SYSTEM_ROLES.admin : role;
  return {
    role: { key: role.key, name: role.name, system: role.system },
    allProjects: def.allProjects,
    permissions: normalizePermissions(def.permissions),
    fields: SENSITIVITY_TAGS.filter((t) => def.fields.includes(t)),
  };
}

/** The role of an active membership, or null when the membership is gone or inactive. One query per request. */
export async function loadAccess(db: Pick<Db, "execute">, tenantId: string, membershipId: string | null): Promise<Access | null> {
  if (!membershipId) return null;
  const res = await db.execute(sql`
    select r.key, r.name, r.system, r.all_projects, r.permissions, r.fields
    from memberships m join roles r on r.tenant_id = m.tenant_id and r.key = m.role
    where m.id = ${membershipId} and m.tenant_id = ${tenantId} and m.active
  `);
  const r = res.rows[0] as Record<string, unknown> | undefined;
  if (!r) return null;
  return accessOf({
    key: String(r.key),
    name: (r.name as string) ?? null,
    system: Boolean(r.system),
    allProjects: Boolean(r.all_projects),
    permissions: (r.permissions as Permissions) ?? {},
    fields: (r.fields as SensitivityTag[]) ?? [],
  });
}

/** Rows of the three system roles for a new tenant, as the roles migration creates them for existing tenants. */
export function systemRoleRows(tenantId: string) {
  return SYSTEM_ROLE_KEYS.map((key) => ({
    tenantId,
    key,
    system: true,
    allProjects: SYSTEM_ROLES[key].allProjects,
    permissions: normalizePermissions(SYSTEM_ROLES[key].permissions),
    fields: [...SYSTEM_ROLES[key].fields],
  }));
}
