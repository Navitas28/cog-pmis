import { sql } from "drizzle-orm";

/**
 * Holds, until the transaction ends, the lock of one entity's imports and reverts in a project (or the whole tenant),
 * so nothing else that writes those records in bulk runs at the same time.
 */
export const importLock = (tenantId: string, projectId: string | null, entity: string) => sql`select pg_advisory_xact_lock(hashtext(${`import:${tenantId}:${projectId ?? "tenant"}:${entity}`}))`;

/** A list of ids as one uuid[] parameter, for `= any(...)` in raw SQL of adapters. */
export const uuidArray = (ids: readonly string[]) => sql`${`{${ids.join(",")}}`}::uuid[]`;
