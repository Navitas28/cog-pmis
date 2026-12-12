import { sql } from "drizzle-orm";

/** A list of ids as one uuid[] parameter, for `= any(...)` in raw SQL of adapters. */
export const uuidArray = (ids: readonly string[]) => sql`${`{${ids.join(",")}}`}::uuid[]`;
