import { sql } from "drizzle-orm";

/**
 * A location with no allocation (gap rule location_no_allocations, ADR 0026): a leaf of the location tree where no
 * BOQ quantity is planned, so its progress and value stay empty. Shared by the gap rule's count and the location list's
 * row marks, so the rows a fix link shows are the rows the gap counts. `node` is the SQL alias of location_nodes.
 */
export const locationWithoutAllocations = (node: string) => {
  const n = sql.raw(node);
  return sql`(not exists (select 1 from location_nodes c where c.parent_id = ${n}.id and c.tenant_id = ${n}.tenant_id)
    and not exists (select 1 from allocations a where a.location_node_id = ${n}.id and a.tenant_id = ${n}.tenant_id))`;
};
