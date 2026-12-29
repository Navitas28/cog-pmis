import { type ImportChoice, type ImportComparison, type ImportMissingRecord, type ImportReplace, keptWithAbove } from "@pmis/shared";

export type MissingChoice = "keep" | "remove";

/** What a person chose so far for each difference between a file and the records that are there (ADR 0047). */
export interface RebaseChoices {
  /** For every missing record without a choice of its own; null until chosen, as removing or keeping is theirs to say. */
  missing: MissingChoice | null;
  missingOf: ReadonlyMap<string, MissingChoice>;
  changed: ImportChoice<"file" | "saved", number>;
  added: ImportChoice<"add" | "skip", number>;
}

export const NO_CHOICES: RebaseChoices = { missing: null, missingOf: new Map(), changed: { default: "file", except: [] }, added: { default: "add", except: [] } };

/** Chooses for one missing record and everything under it. */
export function chooseMissing(c: RebaseChoices, missing: readonly ImportMissingRecord[], id: string, choice: MissingChoice): RebaseChoices {
  const next = new Map(c.missingOf);
  const under = new Set([id]);
  let grew = true;
  while (grew) {
    grew = false;
    for (const m of missing) {
      if (m.parentId && under.has(m.parentId) && !under.has(m.id)) {
        under.add(m.id);
        grew = true;
      }
    }
  }
  for (const x of under) next.set(x, choice);
  return { ...c, missingOf: next };
}

/** What happens to each missing record: null is not chosen yet. One in use stays, and so does one above any that stays. */
export function missingOutcome(c: RebaseChoices, missing: readonly ImportMissingRecord[]): Map<string, { choice: MissingChoice | null; held: boolean }> {
  const byId = new Map(missing.map((m) => [m.id, m]));
  const out = new Map(missing.map((m) => [m.id, { choice: m.inUse ? ("keep" as const) : (c.missingOf.get(m.id) ?? c.missing), held: !!m.inUse }]));
  const stays = keptWithAbove(
    missing.filter((m) => out.get(m.id)!.choice === "keep").map((m) => m.id),
    (id) => {
      const parent = byId.get(id)!.parentId;
      return parent && byId.has(parent) ? parent : null;
    },
  );
  for (const id of stays) if (out.get(id)!.choice === "remove") out.set(id, { choice: "keep", held: true });
  return out;
}

/** The other choice for one row, or back to the one for all. */
export function choose<C extends string>(c: ImportChoice<C, number>, row: number, choice: C): ImportChoice<C, number> {
  const except = c.except.filter((r) => r !== row);
  return { ...c, except: choice === c.default ? except : [...except, row] };
}

/** How many of `total` rows have the choice `want`. */
export const countChosen = <C extends string>(c: ImportChoice<C, number>, want: C, total: number) => (c.default === want ? total - c.except.length : c.except.length);

/** The choices as the API takes them. */
export function rebaseInput(c: RebaseChoices, comparison: ImportComparison): Extract<ImportReplace, { mode: "rebase" }> {
  const outcome = missingOutcome(c, comparison.missing);
  const remove = comparison.missing.filter((m) => outcome.get(m.id)!.choice === "remove").map((m) => m.id);
  const keep = comparison.missing.filter((m) => outcome.get(m.id)!.choice !== "remove").map((m) => m.id);
  // The shorter list travels.
  const missing: ImportChoice<MissingChoice, string> = remove.length <= keep.length ? { default: "keep", except: remove } : { default: "remove", except: keep };
  return { mode: "rebase", revision: comparison.revision, missing, changed: c.changed, added: c.added };
}
