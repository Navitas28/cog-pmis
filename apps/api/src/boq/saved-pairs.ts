import { and, eq } from "drizzle-orm";
import { importBatches } from "../db/schema";
import type { DbOrTx } from "../imports/adapter";

/** A pair saved on a BOQ import batch (plan C7): the file row's code as the file writes it, and the draft item's id. */
export type SavedPair = { key: string; recordId: string };

/** The pairs saved on a BOQ import batch; none before the batch exists. */
export async function savedPairs(db: DbOrTx, tenantId: string, batchId: string): Promise<SavedPair[]> {
  if (!batchId) return [];
  const [row] = await db.select({ pairs: importBatches.pairs }).from(importBatches).where(and(eq(importBatches.id, batchId), eq(importBatches.tenantId, tenantId)));
  return row?.pairs ?? [];
}
