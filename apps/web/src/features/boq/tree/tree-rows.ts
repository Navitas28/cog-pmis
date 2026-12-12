/**
 * Which rows of a tree are on screen (backlog F2): pure, so it is unit tested without a browser.
 * Rows come in tree order, as the API sends them: every parent before its children, each subtree contiguous.
 */
export interface TreeNode {
  id: string;
  parentId: string | null;
  isLeaf: boolean;
}

export interface TreeView<T> {
  /** The rows to show, in tree order. */
  rows: T[];
  /** Ids of the rows that match the search; null without a search. */
  matches: Set<string> | null;
  /** Ids of every row that has children, for collapse all. */
  groupIds: string[];
}

/**
 * The rows to show: with a search, the matches, their ancestors (so a match is always seen in its place) and what
 * is under a matching parent; then everything under a collapsed row is hidden. One pass for each step, so 10,000 rows
 * take a few milliseconds.
 */
export function treeView<T extends TreeNode>(rows: readonly T[], opts: { collapsed: ReadonlySet<string>; match?: (row: T) => boolean }): TreeView<T> {
  const groupIds = rows.filter((r) => !r.isLeaf).map((r) => r.id);
  let included: readonly T[] = rows;
  let matches: Set<string> | null = null;
  if (opts.match) {
    matches = new Set<string>();
    const parentOf = new Map<string, string | null>();
    /** Rows under a matching parent: shown with it. */
    const underMatch = new Set<string>();
    const keep = new Set<string>();
    for (const r of rows) {
      parentOf.set(r.id, r.parentId);
      if (r.parentId !== null && (matches.has(r.parentId) || underMatch.has(r.parentId))) {
        underMatch.add(r.id);
        keep.add(r.id);
      }
      if (opts.match(r)) {
        matches.add(r.id);
        // Ancestors, up to the first one already kept (its own ancestors are kept too).
        for (let id: string | null = r.id; id !== null && !keep.has(id); id = parentOf.get(id) ?? null) keep.add(id);
      }
    }
    included = rows.filter((r) => keep.has(r.id));
  }
  if (opts.collapsed.size === 0) return { rows: [...included], matches, groupIds };
  const hidden = new Set<string>();
  const shown: T[] = [];
  for (const r of included) {
    if (r.parentId !== null && (opts.collapsed.has(r.parentId) || hidden.has(r.parentId))) hidden.add(r.id);
    else shown.push(r);
  }
  return { rows: shown, matches, groupIds };
}
