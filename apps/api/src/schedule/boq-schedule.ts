/**
 * The rules of building a schedule from the BOQ (ADR 0050), without a database: which items become activities, the
 * outline they get, and what stops it. The outline is worked out as the activity import does (outlineParents), so the
 * preview shows the tree that is saved.
 */
import { createHash } from "node:crypto";
import { ACTIVITY_DEFINITION, type BoqScheduleRow, type DateSpan, inSentence } from "@pmis/shared";
import type { Label } from "../imports/adapter";
import type { ImportCell } from "../imports/readers/reader";
import { compareWbs, outlineDepths, outlineParents, wbsKey } from "./activity-rows";

export interface BoqScheduleItem {
  id: string;
  parentId: string | null;
  code: string;
  name: string;
  isLeaf: boolean;
  status: string;
  assigned: boolean;
}

export interface BoqSchedulePlan {
  rows: BoqScheduleRow[];
  problems: string[];
  warnings: string[];
  /** Changes whenever the planned activities do. */
  revision: string;
}

const MAX_CODE = ACTIVITY_DEFINITION.fields.find((f) => f.key === "wbs")!.validation!.maxLength!;
/** Linked work names items in one comma-separated text, so a code holding a separator cannot be named there. */
const nameable = (code: string) => !/[,;]/.test(code);
const some = (codes: string[]) => (codes.length > 5 ? `${codes.slice(0, 5).join(", ")} and ${codes.length - 5} more` : codes.join(", "));

/** Items that become activities: every one not cancelled, without groups that have nothing left under them. */
export function planBoqSchedule(items: readonly BoqScheduleItem[], label: Label): BoqSchedulePlan {
  const byId = new Map(items.map((i) => [i.id, i]));
  const kept = new Set<string>();
  for (const leaf of items) {
    if (!leaf.isLeaf || leaf.status === "cancelled") continue;
    for (let i: BoqScheduleItem | undefined = leaf; i && !kept.has(i.id); i = i.parentId ? byId.get(i.parentId) : undefined) kept.add(i.id);
  }
  const used = items.filter((i) => kept.has(i.id));
  const problems: string[] = [];
  const warnings: string[] = [];
  const itemsWord = label("boq_item", "many");
  const activity = inSentence(label("activity", "one"));

  const byKey = new Map<string, BoqScheduleItem>();
  const same: string[] = [];
  for (const i of used) {
    const other = byKey.get(wbsKey(i.code));
    if (other) same.push(`${other.code} and ${i.code}`);
    else byKey.set(wbsKey(i.code), i);
  }
  if (same.length) problems.push(`${itemsWord} with the same code cannot both become ${inSentence(label("activity", "many"))}: ${some(same)}. Give each its own code.`);
  const long = used.filter((i) => i.code.trim().length > MAX_CODE).map((i) => i.code);
  if (long.length) problems.push(`${itemsWord} with a code longer than ${MAX_CODE} characters: ${some(long)}. Shorten the code.`);

  const { parents } = outlineParents(new Map([...byKey].map(([k, i]) => [k, { wbs: i.code, parent: i.parentId ? (byId.get(i.parentId)?.code ?? null) : null }])));
  const depths = outlineDepths(parents);
  const children = new Map<string | null, string[]>();
  for (const [k, p] of parents) children.set(p, [...(children.get(p) ?? []), k]);
  // The code of one item can put it under another that carries work itself (1.2.1 under the item 1.2).
  const covered = [...byKey].filter(([k, i]) => i.isLeaf && children.has(k)).map(([, i]) => i.code);
  if (covered.length) problems.push(`${itemsWord} with work of their own that other codes sit under: ${some(covered)}. A summary cannot carry work; change the codes first.`);

  const rows: BoqScheduleRow[] = [];
  const place = (parent: string | null) => {
    for (const k of (children.get(parent) ?? []).sort((a, b) => compareWbs(byKey.get(a)!.code, byKey.get(b)!.code))) {
      const i = byKey.get(k)!;
      const isSummary = !i.isLeaf;
      rows.push({ code: i.code, name: i.name, parent: parent === null ? null : byKey.get(parent)!.code, depth: depths.get(k)!, isSummary, assigned: !isSummary && i.assigned });
      place(k);
    }
  };
  place(null);
  // Every item under this group moved to another by its code: it would be an activity without work or dates.
  const empty = rows.filter((r) => r.isSummary && !children.has(wbsKey(r.code))).map((r) => r.code);
  if (empty.length) problems.push(`Groups whose items have the codes of another group: ${some(empty)}. Change the codes first.`);
  const unnamed = rows.filter((r) => !r.isSummary && !nameable(r.code)).map((r) => r.code);
  if (unnamed.length) warnings.push(`${itemsWord} with a comma or semicolon in their code are not linked by themselves: ${some(unnamed)}. Link the ${activity} to its work after saving.`);

  const revision = createHash("sha256").update(JSON.stringify(rows.map((r) => [r.code, r.name, r.parent, r.isSummary]))).digest("hex").slice(0, 16);
  return { rows, problems, warnings, revision };
}

/** The table the activity import reads, and its mapping: groups without dates, items with theirs and their own code as linked work. */
export function boqScheduleTable(rows: readonly BoqScheduleRow[], datesOf: (code: string) => DateSpan): { rows: ImportCell[][]; mapping: Record<string, number> } {
  return {
    rows: [
      ["WBS", "Name", "Parent", "Planned start", "Planned finish", "BOQ items"],
      ...rows.map((r): ImportCell[] => {
        const d = r.isSummary ? null : datesOf(r.code);
        return [r.code, r.name, r.parent, d?.start ?? null, d?.finish ?? null, !r.isSummary && nameable(r.code) ? r.code : null];
      }),
    ],
    mapping: { wbs: 0, name: 1, parent: 2, plannedStart: 3, plannedFinish: 4, boqItems: 5 },
  };
}
