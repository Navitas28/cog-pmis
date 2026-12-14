import { type SQL, sql } from "drizzle-orm";

/**
 * The project's alignment (domain model 18): the first by name. A subquery to select from or join laterally, so every
 * screen takes the same one:
 *
 *   sql`select a.id from ${projectAlignment(projectId, tenantId)} a`
 *   sql`left join lateral ${projectAlignment(sql`p.id`, sql`p.tenant_id`)} a on true`
 */
export const projectAlignment = (projectId: string | SQL, tenantId: string | SQL): SQL =>
  sql`(select * from alignments where project_id = ${projectId} and tenant_id = ${tenantId} order by name limit 1)`;
