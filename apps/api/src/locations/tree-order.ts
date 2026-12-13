/**
 * Orders locations depth first: each one right after its parent, before the next sibling of that parent, keeping the
 * given order among siblings. Lists that show the tree flat, indented by depth (the location pickers), need it: sort
 * numbers restart at every level (a project import numbers each level from 0), so a plain sort mixes the levels.
 * Rows whose parent is not in the list are taken as roots.
 */
export function inTreeOrder<T extends { id: string; parentId: string | null }>(rows: readonly T[]): T[] {
  const ids = new Set(rows.map((r) => r.id));
  const children = new Map<string | null, T[]>();
  for (const r of rows) {
    const parent = r.parentId && ids.has(r.parentId) ? r.parentId : null;
    children.set(parent, [...(children.get(parent) ?? []), r]);
  }
  const out: T[] = [];
  const walk = (parent: string | null) => {
    for (const r of children.get(parent) ?? []) {
      out.push(r);
      walk(r.id);
    }
  };
  walk(null);
  return out;
}
