import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from "@nestjs/common";
import type { BoqPairingDraft, BoqPairingFileRow, BoqPairingView, BoqPairsInput, ImportBatchView } from "@pmis/shared";
import { decimal, inSentence } from "@pmis/shared";
import { and, asc, eq, inArray, sql } from "drizzle-orm";
import { InjectDb, type Db } from "../common/db.module";
import { projectLabels } from "../common/labels";
import type { RequestContext } from "../common/request-context";
import { importBatches, importBatchRows } from "../db/schema";
import { ImportsService } from "../imports/imports.service";
import { upstreamContract } from "../variations/variation-store";
import { pairBoqItems, type PairingRow } from "./boq-pairing";
import { type SavedPair, savedPairs } from "./saved-pairs";

const keyOf = (code: unknown) => String(code ?? "").trim().toLowerCase();
const text = (v: unknown) => (v === null || v === undefined || v === "" ? null : String(v));
const num = (v: unknown) => (v === null || v === undefined || v === "" ? null : decimal.norm(String(v)));

interface Sides {
  file: BoqPairingFileRow[];
  drafts: BoqPairingDraft[];
  /** Codes of items that are not drafts: the engine matches file rows with them by code, so they are not paired. */
  others: Set<string>;
  saved: SavedPair[];
}

/**
 * The pairing step of a BOQ import (plan C7, shortcut 91): proposes pairs of the checked file's rows with the
 * project's draft BOQ items (pairBoqItems), and saves the pairs people confirm on the batch, then checks the file
 * again so the dry run shows the paired rows as updates of their drafts. The BOQ import adapter applies the saved
 * pairs in every later step of the batch: dry run, commit and revert.
 */
@Injectable()
export class BoqPairingService {
  constructor(
    @InjectDb() private readonly db: Db,
    private readonly imports: ImportsService,
  ) {}

  async view(ctx: RequestContext, batchId: string): Promise<BoqPairingView> {
    const batch = await this.batch(ctx, batchId);
    return this.compute(batch, await this.sides(ctx, batch));
  }

  /** Replaces the saved pairs and checks the file again. Only the uploader, between the check and the commit. */
  async save(ctx: RequestContext, batchId: string, input: BoqPairsInput): Promise<{ batch: ImportBatchView; pairing: BoqPairingView }> {
    const batch = await this.batch(ctx, batchId);
    if (!batch.mine) throw new ForbiddenException("Only the person who uploaded this file can continue its import.");
    if (batch.status !== "validated" || !batch.sheet || !batch.mapping) throw new ConflictException("Rows are paired after the file is checked and before it is saved.");
    const sides = await this.sides(ctx, batch);
    const { label } = await projectLabels(this.db, ctx.tenantId, batch.projectId!);
    const item = label("boq_item", "one");
    const fileByKey = new Map(sides.file.map((r) => [keyOf(r.code), r]));
    const draftById = new Map(sides.drafts.map((d) => [d.id, d]));
    const seenKeys = new Set<string>();
    const seenIds = new Set<string>();
    const pairs: SavedPair[] = [];
    for (const p of input.pairs) {
      const row = fileByKey.get(keyOf(p.key));
      const draft = draftById.get(p.recordId);
      if (!row) throw new BadRequestException(`Row ${p.key} is not in the file, or has errors.`);
      if (!draft) throw new BadRequestException(`The ${inSentence(item)} paired with ${p.key} is not a draft ${inSentence(item)} of this ${inSentence(label("boq", "one"))}.`);
      if (seenKeys.has(keyOf(p.key))) throw new BadRequestException(`Row ${row.code} is paired twice; pair it with one ${inSentence(item)}.`);
      if (seenIds.has(draft.id)) throw new BadRequestException(`${item} ${draft.code} is paired twice; pair it with one row.`);
      if (fileByKey.has(keyOf(draft.code))) throw new BadRequestException(`${item} ${draft.code} has a row of its own in the file, so it is not paired with ${row.code}.`);
      seenKeys.add(keyOf(p.key));
      seenIds.add(draft.id);
      pairs.push({ key: row.code, recordId: draft.id });
    }
    const [moved] = await this.db
      .update(importBatches)
      .set({ pairs })
      .where(and(eq(importBatches.id, batch.id), eq(importBatches.tenantId, ctx.tenantId), eq(importBatches.status, "validated")))
      .returning({ id: importBatches.id });
    if (!moved) throw new ConflictException("This import changed meanwhile; open it again.");
    const checked = await this.imports.dryRun(ctx, batch.id, { sheet: batch.sheet, headerRow: batch.headerRow, mapping: batch.mapping });
    return { batch: checked, pairing: await this.compute(checked, { ...sides, saved: pairs }) };
  }

  /** The batch, if the caller may see it and it imports BOQ items. */
  private async batch(ctx: RequestContext, batchId: string): Promise<ImportBatchView> {
    const batch = await this.imports.get(ctx, batchId);
    if (batch.entity !== "boq_item" || !batch.projectId) throw new NotFoundException("Import not found");
    return batch;
  }

  /** The file's rows as the last check read them, and the project's items. */
  private async sides(ctx: RequestContext, batch: ImportBatchView): Promise<Sides> {
    const tenantId = ctx.tenantId;
    const rows = await this.db
      .select({ rowNumber: importBatchRows.rowNumber, values: importBatchRows.values })
      .from(importBatchRows)
      .where(and(eq(importBatchRows.batchId, batch.id), eq(importBatchRows.tenantId, tenantId), inArray(importBatchRows.action, ["create", "update", "skip"])))
      .orderBy(asc(importBatchRows.rowNumber));
    const contract = await upstreamContract(this.db, tenantId, batch.projectId!);
    const items = contract
      ? ((
          await this.db.execute(sql`
            select id, code, name, parent_id, status, is_leaf from boq_items
            where tenant_id = ${tenantId} and project_id = ${batch.projectId} and contract_id = ${contract.id}
            order by sort, code
          `)
        ).rows as { id: string; code: string; name: string; parent_id: string | null; status: string; is_leaf: boolean }[])
      : [];
    // In the order of the BOQ: each item followed by its sub-items.
    const children = new Map<string | null, typeof items>();
    const ids = new Set(items.map((i) => i.id));
    for (const i of items) {
      const p = i.parent_id && ids.has(i.parent_id) ? i.parent_id : null;
      children.set(p, [...(children.get(p) ?? []), i]);
    }
    const inOrder: typeof items = [];
    const walk = (parent: string | null) => {
      for (const i of children.get(parent) ?? []) {
        inOrder.push(i);
        walk(i.id);
      }
    };
    walk(null);
    const others = new Set(items.filter((i) => i.status !== "draft").map((i) => keyOf(i.code)));
    const file: BoqPairingFileRow[] = [];
    const seen = new Set<string>();
    for (const r of rows) {
      const code = text(r.values.code);
      if (!code || others.has(keyOf(code)) || seen.has(keyOf(code))) continue;
      seen.add(keyOf(code));
      file.push({ key: code, rowNumber: r.rowNumber, code, name: String(r.values.name ?? ""), parentKey: text(r.values.parentCode), unit: text(r.values.unit), quantity: num(r.values.quantity), rate: num(r.values.rate) });
    }
    // Parents by the file's own code text, so a parent written in another case is found.
    const fileKey = new Map(file.map((r) => [keyOf(r.code), r.key]));
    for (const r of file) r.parentKey = r.parentKey ? (fileKey.get(keyOf(r.parentKey)) ?? null) : null;
    const draftIds = new Set(items.filter((i) => i.status === "draft").map((i) => i.id));
    const drafts = inOrder.filter((i) => draftIds.has(i.id)).map((i) => ({ id: i.id, code: i.code, name: i.name, parentId: i.parent_id && draftIds.has(i.parent_id) ? i.parent_id : null, isLeaf: i.is_leaf }));
    return { file, drafts, others, saved: await savedPairs(this.db, tenantId, batch.id) };
  }

  private compute(batch: ImportBatchView, sides: Sides): BoqPairingView {
    const fileKey = new Map(sides.file.map((r) => [keyOf(r.code), r.key]));
    const pinned = sides.saved.flatMap((p) => (fileKey.has(keyOf(p.key)) ? [{ fileKey: fileKey.get(keyOf(p.key))!, draftKey: p.recordId }] : []));
    const toRow = (r: { key: string; code: string; name: string; parentKey: string | null }): PairingRow => r;
    const result = pairBoqItems({
      file: sides.file.map(toRow),
      drafts: sides.drafts.map((d) => ({ key: d.id, code: d.code, name: d.name, parentKey: d.parentId })),
      pinned,
    });
    const confirmed = new Set(pinned.map((p) => `${p.fileKey}\n${p.draftKey}`));
    const pairs = result.pairs.map((p) => ({ fileKey: p.fileKey, draftId: p.draftKey, by: p.by, score: p.score, reasons: p.reasons, confirmed: confirmed.has(`${p.fileKey}\n${p.draftKey}`) }));
    return {
      batchId: batch.id,
      file: sides.file,
      drafts: sides.drafts,
      pairs,
      ambiguous: result.ambiguous.map((a) => ({ fileKey: a.fileKey, draftIds: a.draftKeys, score: a.score })),
      unpairedFile: result.unpairedFile,
      unpairedDrafts: result.unpairedDrafts,
      counts: {
        code: pairs.filter((p) => p.by === "code").length,
        confirmed: pairs.filter((p) => p.confirmed).length,
        proposed: pairs.filter((p) => p.by === "name" && !p.confirmed).length,
        unpairedFile: result.unpairedFile.length,
        unpairedDrafts: result.unpairedDrafts.length,
      },
    };
  }
}
