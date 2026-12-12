import { useCallback, useDeferredValue, useMemo, useState } from "react";
import { type TreeNode, treeView } from "./tree-rows";

export interface TreeRows<T> {
  /** The rows to show, in tree order. */
  rows: T[];
  /** Ids of the rows that match the search; null without a search. */
  matches: Set<string> | null;
  /** The search the rows are for: it lags the typed text while a large tree is filtered. */
  query: string;
  isCollapsed: (id: string) => boolean;
  toggle: (id: string) => void;
  expandAll: () => void;
  collapseAll: () => void;
  /** Whether no row is collapsed, and whether every row with children is. */
  allExpanded: boolean;
  allCollapsed: boolean;
}

const EMPTY = new Set<string>();

/**
 * Expand, collapse and search state of a tree of rows (backlog F2); the rows themselves come from the pure `treeView`.
 * A search has its own collapse state, which starts with everything open each time the search changes, so collapsing
 * rows before searching never hides a match.
 * `searchText` gives the text a row is found by; keep it stable (a module-level function).
 */
export function useTreeRows<T extends TreeNode>(rows: readonly T[], search: string, searchText: (row: T) => string): TreeRows<T> {
  const query = useDeferredValue(search.trim().toLowerCase());
  const [browseCollapsed, setBrowseCollapsed] = useState<ReadonlySet<string>>(EMPTY);
  const [searchCollapsed, setSearchCollapsed] = useState<{ query: string; ids: ReadonlySet<string> }>({ query: "", ids: EMPTY });
  const collapsed = query ? (searchCollapsed.query === query ? searchCollapsed.ids : EMPTY) : browseCollapsed;
  const setCollapsed = useCallback(
    (next: (prev: ReadonlySet<string>) => ReadonlySet<string>) => {
      if (query) setSearchCollapsed((s) => ({ query, ids: next(s.query === query ? s.ids : EMPTY) }));
      else setBrowseCollapsed(next);
    },
    [query],
  );

  const haystack = useMemo(() => new Map(rows.map((r) => [r.id, searchText(r).toLowerCase()])), [rows, searchText]);
  const view = useMemo(() => treeView(rows, { collapsed, match: query ? (r) => haystack.get(r.id)!.includes(query) : undefined }), [rows, collapsed, query, haystack]);

  const toggle = useCallback(
    (id: string) =>
      setCollapsed((prev) => {
        const next = new Set(prev);
        if (!next.delete(id)) next.add(id);
        return next;
      }),
    [setCollapsed],
  );
  const groupIds = view.groupIds;
  const expandAll = useCallback(() => setCollapsed(() => EMPTY), [setCollapsed]);
  const collapseAll = useCallback(() => setCollapsed(() => new Set(groupIds)), [setCollapsed, groupIds]);
  const isCollapsed = useCallback((id: string) => collapsed.has(id), [collapsed]);

  return {
    rows: view.rows,
    matches: view.matches,
    query,
    isCollapsed,
    toggle,
    expandAll,
    collapseAll,
    allExpanded: collapsed.size === 0,
    allCollapsed: groupIds.length > 0 && groupIds.every((id) => collapsed.has(id)),
  };
}
