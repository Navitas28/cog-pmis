import { useCallback, useDeferredValue, useMemo, useState } from "react";
import { type TreeNode, treeView } from "./tree-rows";

export interface TreeRows<T> {
  /** The rows to show, in tree order. */
  rows: T[];
  /** Ids of the rows that match the search and the filter; null with neither. */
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

/** Rows narrowed by something other than the search (a fix-link filter): `key` names it, `match` keeps a row. */
export interface TreeFilter<T> {
  key: string;
  match: (row: T) => boolean;
}

/**
 * Expand, collapse and search state of a tree of rows (backlog F2); the rows themselves come from the pure `treeView`.
 * A search or filter has its own collapse state, which starts with everything open each time the search or filter
 * changes, so collapsing rows before searching never hides a match. A filter and a search together keep the rows
 * that match both.
 * `searchText` gives the text a row is found by; keep it stable (a module-level function), and the filter too.
 */
export function useTreeRows<T extends TreeNode>(rows: readonly T[], search: string, searchText: (row: T) => string, filter: TreeFilter<T> | null = null): TreeRows<T> {
  const query = useDeferredValue(search.trim().toLowerCase());
  /** What narrows the rows now; empty while browsing the whole tree. */
  const narrowedBy = query || filter ? `${filter?.key ?? ""}\u0000${query}` : "";
  const [browseCollapsed, setBrowseCollapsed] = useState<ReadonlySet<string>>(EMPTY);
  const [searchCollapsed, setSearchCollapsed] = useState<{ query: string; ids: ReadonlySet<string> }>({ query: "", ids: EMPTY });
  const collapsed = narrowedBy ? (searchCollapsed.query === narrowedBy ? searchCollapsed.ids : EMPTY) : browseCollapsed;
  const setCollapsed = useCallback(
    (next: (prev: ReadonlySet<string>) => ReadonlySet<string>) => {
      if (narrowedBy) setSearchCollapsed((s) => ({ query: narrowedBy, ids: next(s.query === narrowedBy ? s.ids : EMPTY) }));
      else setBrowseCollapsed(next);
    },
    [narrowedBy],
  );

  const haystack = useMemo(() => new Map(rows.map((r) => [r.id, searchText(r).toLowerCase()])), [rows, searchText]);
  const keep = filter?.match;
  const view = useMemo(() => {
    const found = query ? (r: T) => haystack.get(r.id)!.includes(query) : null;
    const match = found && keep ? (r: T) => keep(r) && found(r) : (found ?? keep);
    return treeView(rows, { collapsed, match });
  }, [rows, collapsed, query, haystack, keep]);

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
