import type { BoqPairingFileRow, BoqPairingView, BoqPairsInput } from "@pmis/shared";

/** The file row chosen for each draft item, by draft item id; "" for none. */
export type PairChoices = Record<string, string>;

/** What the pairing step starts from: the pairs confirmed before and the pairs proposed by name. Pairs by code always apply and are not choices. */
export function initialChoices(view: BoqPairingView): PairChoices {
  return Object.fromEntries(view.pairs.filter((p) => p.by !== "code").map((p) => [p.draftId, p.fileKey]));
}

/**
 * The file rows a draft item can be paired with: the rows it tied on first, then its current row, then every row that
 * no other draft item has, in file order. Rows paired by code are never offered.
 */
export function candidateRows(view: BoqPairingView, draftId: string, choices: PairChoices): BoqPairingFileRow[] {
  const byCode = new Set(view.pairs.filter((p) => p.by === "code").map((p) => p.fileKey));
  const takenElsewhere = new Set(Object.entries(choices).flatMap(([d, k]) => (d !== draftId && k ? [k] : [])));
  const tied = view.ambiguous.filter((a) => a.draftIds.includes(draftId)).map((a) => a.fileKey);
  const order = [...tied, ...(choices[draftId] ? [choices[draftId]] : []), ...view.file.map((r) => r.key)];
  const rows = new Map(view.file.map((r) => [r.key, r]));
  const out: BoqPairingFileRow[] = [];
  const seen = new Set<string>();
  for (const key of order) {
    if (seen.has(key) || byCode.has(key) || takenElsewhere.has(key) || !rows.has(key)) continue;
    seen.add(key);
    out.push(rows.get(key)!);
  }
  return out;
}

/** The pairs to save from the choices, and the rows chosen for more than one draft item (saving waits until they are fixed). */
export function pairsToSave(view: BoqPairingView, choices: PairChoices): { pairs: BoqPairsInput["pairs"]; twice: string[] } {
  const drafts = new Set(view.drafts.map((d) => d.id));
  const pairs = Object.entries(choices)
    .filter(([d, k]) => k && drafts.has(d))
    .map(([recordId, key]) => ({ key, recordId }));
  const count = new Map<string, number>();
  for (const p of pairs) count.set(p.key, (count.get(p.key) ?? 0) + 1);
  return { pairs, twice: [...count].filter(([, n]) => n > 1).map(([k]) => k) };
}
