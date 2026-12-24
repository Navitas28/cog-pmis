import { ADMIN_ROLE, type Action, type ModuleKey } from "@pmis/shared";
import { sql } from "drizzle-orm";

/*
 * SQL conditions on a membership `m` joined to its role `r` (`memberships m join roles r on r.tenant_id = m.tenant_id
 * and r.key = m.role`). Shared so every place that picks people for a project applies the same rules.
 */

/** The membership can open the project: the admin role, a role over every project, or a member of this one. */
export const canOpenProject = (tenantId: string, projectId: string) =>
  sql`(r.key = ${ADMIN_ROLE} or r.all_projects or exists (select 1 from project_members pm where pm.project_id = ${projectId} and pm.membership_id = m.id and pm.tenant_id = ${tenantId}))`;

/** The role has the action on the module; admins always have. */
export const mayDo = (module: ModuleKey, action: Action) => sql`(r.key = ${ADMIN_ROLE} or coalesce(r.permissions -> ${module}, '[]'::jsonb) @> ${JSON.stringify([action])}::jsonb)`;

/** The role may approve on the module; admins always may. */
export const mayApprove = (module: ModuleKey) => mayDo(module, "approve");

/** The membership can open the project and has the action on the module. */
export const canDoOnProject = (tenantId: string, projectId: string, module: ModuleKey, action: Action) => sql`(${canOpenProject(tenantId, projectId)} and ${mayDo(module, action)})`;
