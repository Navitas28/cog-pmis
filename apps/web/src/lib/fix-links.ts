/**
 * Fix links (ADR 0026, plan B5): a data gap links to the page where it is fixed, with search params that filter that
 * page to the records the gap counts (`/boq?missing=rate`). The params come from the gap rule catalogue in
 * @pmis/shared, so a page accepts exactly the filters its fix links use, and rows are matched by the rule key the
 * list endpoint marks them with (`row.gaps`), counted by the same predicate as the gap.
 */
import { GAP_RULE_KEYS, GAP_RULES, type GapRuleKey } from "@pmis/shared";

/** The search params of a page's fix links; a page holds at most one filter at a time. */
export type FixSearch = Record<string, string>;

/** The rules whose fix link opens the page with a filter. */
const rulesOf = (path: string) => GAP_RULE_KEYS.filter((k) => GAP_RULES[k].fix.path === path && Object.keys(GAP_RULES[k].fix.search).length > 0);

const matches = (want: Record<string, string>, search: Record<string, unknown>) => Object.entries(want).every(([k, v]) => search[k] === v);

/** The gap rule whose fix link the search came from, or null when the page is not filtered. */
export function fixLinkRule(path: string, search: Record<string, unknown>): GapRuleKey | null {
  return rulesOf(path).find((k) => matches(GAP_RULES[k].fix.search, search)) ?? null;
}

/** Route search validation for a page: keeps the params of one of the page's fix links and drops everything else. */
export function validateFixSearch(path: string) {
  return (search: Record<string, unknown>): FixSearch => {
    const rule = fixLinkRule(path, search);
    return rule ? { ...GAP_RULES[rule].fix.search } : {};
  };
}

/** Ids of the rows that match and of every row above them, so a filtered tree still shows where each match sits. */
export function keepWithAncestors<T extends { id: string; parentId: string | null }>(rows: readonly T[], match: (row: T) => boolean): Set<string> {
  const parentOf = new Map(rows.map((r) => [r.id, r.parentId]));
  const keep = new Set<string>();
  for (const r of rows) {
    if (!match(r)) continue;
    for (let id: string | null = r.id; id !== null && !keep.has(id); id = parentOf.get(id) ?? null) keep.add(id);
  }
  return keep;
}
