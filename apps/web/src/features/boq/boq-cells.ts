import { type GapRuleKey, inSentence } from "@pmis/shared";
import type { BoqRow } from "@/lib/types";

/** The BOQ grid columns an empty cell asks to be filled in. */
export type FillField = "unit" | "quantity" | "rate";

/** The column each BOQ fix link (`/boq?missing=rate`) is about. */
const FIX_FIELD: Partial<Record<GapRuleKey, FillField>> = { boq_item_no_unit: "unit", boq_item_no_quantity: "quantity", boq_item_no_rate: "rate" };

/** What an empty cell asks for; the unit of measure is a domain word, so it comes from the labels. */
const PLACEHOLDER: Record<FillField, (L: (key: string) => string) => string> = {
  unit: (L) => `Add ${inSentence(L("measure_unit"))}`,
  quantity: () => "Add quantity",
  rate: () => "Add rate",
};

/**
 * What an empty unit, quantity or rate cell of the BOQ grid shows: a muted placeholder where the person can type the
 * value (a leaf whose cell is editable), and a light highlight on the column a fix link is about, on the rows its gap
 * counts, so the cells to fill stand out.
 */
export function emptyCellHint(field: FillField, row: Pick<BoqRow, "isLeaf" | "gaps" | FillField>, opts: { editable: boolean; fixRule: GapRuleKey | null; L: (key: string) => string }): { placeholder: string | null; highlight: boolean } {
  const value = row[field];
  const empty = value === null || value === undefined || value === "";
  return {
    placeholder: row.isLeaf && opts.editable && empty ? PLACEHOLDER[field](opts.L) : null,
    highlight: !!opts.fixRule && FIX_FIELD[opts.fixRule] === field && row.gaps.includes(opts.fixRule),
  };
}

/**
 * The tooltip of a description cell. The name alone is shown only when the cell cuts it off (`always` false); a
 * description that says more than the name is shown even when the name fits, as the grid has no column for it.
 */
export function descriptionTip(name: string, description: string | null | undefined): { text: string; always: boolean } {
  const more = description?.trim() ?? "";
  const plain = (s: string) => s.toLowerCase().replace(/\s+/g, " ").trim();
  if (!more || plain(name).includes(plain(more))) return { text: name, always: false };
  return { text: plain(more).startsWith(plain(name)) ? more : `${name}\n${more}`, always: true };
}
