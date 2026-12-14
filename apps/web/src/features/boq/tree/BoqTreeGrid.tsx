/**
 * The BOQ as a tree grid (backlog F2): AG Grid Community with tree rows of our own, no Enterprise licence (ADR 0001
 * addendum). The grid gets only the rows on screen from `useTreeRows`; row virtualisation stays on (fixed row
 * height, stable row ids), so 10,000 rows scroll, expand and collapse smoothly.
 * The tree state reaches the cells through React context: a toggle redraws the visible cells, not the columns.
 */
import type { CellKeyDownEvent, CellValueChangedEvent, ColDef, GridApi, ICellRendererParams } from "ag-grid-community";
import { AgGridReact } from "ag-grid-react";
import { ChevronRight, ChevronsDownUp, ChevronsUpDown, Search, X } from "lucide-react";
import { createContext, Fragment, useCallback, useContext, useMemo, useState } from "react";
import { gridTheme } from "@/components/grid";
import { TruncatedCellText } from "@/components/grid-tooltip";
import { Button, Input } from "@/components/ui";
import { formatCount } from "@/lib/format";
import { inSentence, useLabels } from "@/lib/labels";
import type { BoqRow } from "@/lib/types";
import { cn } from "@/lib/cn";
import { descriptionTip } from "../boq-cells";
import type { TreeRows } from "./useTreeRows";

const INDENT = 20;

const TreeContext = createContext<Pick<TreeRows<BoqRow>, "isCollapsed" | "toggle" | "query" | "matches"> | null>(null);
const useTree = () => useContext(TreeContext)!;

/** The code cell: indent guides, a chevron on rows with children, the code. */
function TreeCell({ data }: ICellRendererParams<BoqRow>) {
  const tree = useTree();
  if (!data) return null;
  const open = !tree.isCollapsed(data.id);
  return (
    <span className="relative flex h-full items-center" style={{ paddingLeft: data.depth * INDENT }}>
      {Array.from({ length: data.depth }, (_, i) => (
        <span key={i} aria-hidden className="absolute inset-y-0 border-l border-slate-200" style={{ left: i * INDENT + 9 }} />
      ))}
      {data.isLeaf ? (
        <span className="w-5 shrink-0" />
      ) : (
        <button
          type="button"
          className="grid size-5 shrink-0 place-items-center rounded text-muted transition-colors hover:bg-brand-100 hover:text-brand-700"
          aria-label={open ? `Collapse ${data.code}` : `Expand ${data.code}`}
          aria-expanded={open}
          onClick={(e) => {
            e.stopPropagation();
            tree.toggle(data.id);
          }}
        >
          <ChevronRight className={cn("size-4 transition-transform duration-150", open && "rotate-90")} />
        </button>
      )}
      <span className={cn("ml-1 truncate", !data.isLeaf && "font-semibold text-ink")}>{data.code}</span>
    </span>
  );
}

/** Text with the searched words marked. */
function SearchHighlight({ value }: ICellRendererParams<BoqRow>) {
  const { query } = useTree();
  const text = value === null || value === undefined ? "" : String(value);
  const at = query ? text.toLowerCase().indexOf(query) : -1;
  if (at < 0) return <>{text}</>;
  return (
    <Fragment>
      {text.slice(0, at)}
      <mark className="rounded-sm bg-amber-100 px-px text-ink">{text.slice(at, at + query.length)}</mark>
      {text.slice(at + query.length)}
    </Fragment>
  );
}

/**
 * The description cell: the name with the searched words marked. Its tooltip shows only when the cell cuts the name
 * off, or when the item has a description that says more than its name (descriptionTip).
 */
export function DescriptionCell(params: ICellRendererParams<BoqRow>) {
  if (!params.data) return null;
  const tip = descriptionTip(params.data.name, params.data.description);
  return (
    <TruncatedCellText params={params} tooltip={tip.text} always={tip.always}>
      <SearchHighlight {...params} />
    </TruncatedCellText>
  );
}

/** Shown when a search or filter finds nothing; `text` replaces the search wording. */
function NoMatches({ text }: { text?: string }) {
  const L = useLabels();
  return <span className="text-muted">{text ?? `No ${inSentence(L("boq_item", "many"))} match this search`}</span>;
}

export function BoqTreeGrid({
  tree,
  columns,
  selectable,
  onSelectionChanged,
  onCellValueChanged,
  noRowsText,
}: {
  tree: TreeRows<BoqRow>;
  /** The columns after the code column. */
  columns: ColDef<BoqRow>[];
  selectable: boolean;
  onSelectionChanged: (rows: BoqRow[]) => void;
  onCellValueChanged: (e: CellValueChangedEvent<BoqRow>) => void;
  /** What an empty grid says, when it is not a search that found nothing. */
  noRowsText?: string;
}) {
  const columnDefs = useMemo<ColDef<BoqRow>[]>(
    () => [{ headerName: "Code", field: "code", colId: "code", pinned: "left", width: 160, cellRenderer: TreeCell }, ...columns],
    [columns],
  );
  const { isCollapsed, toggle, query, matches } = tree;
  const context = useMemo(() => ({ isCollapsed, toggle, query, matches }), [isCollapsed, toggle, query, matches]);
  // Enter or space on a code cell opens or closes the row, like the chevron.
  const onCellKeyDown = useCallback(
    (e: CellKeyDownEvent<BoqRow>) => {
      const key = (e.event as KeyboardEvent | null)?.key;
      if (e.column.getColId() === "code" && e.data && !e.data.isLeaf && (key === "Enter" || key === " ")) {
        e.event?.preventDefault();
        toggle(e.data.id);
      }
    },
    [toggle],
  );

  const edge = useRightEdge();

  return (
    <TreeContext.Provider value={context}>
      <div className="relative h-full">
        <AgGridReact<BoqRow>
          theme={gridTheme}
          rowData={tree.rows}
          columnDefs={columnDefs}
          getRowId={(p) => p.data.id}
          rowSelection={selectable ? { mode: "multiRow", checkboxes: true, headerCheckbox: true, enableClickSelection: false } : undefined}
          selectionColumnDef={{ pinned: "left", width: 48 }}
          onSelectionChanged={(e) => onSelectionChanged(e.api.getSelectedRows())}
          onCellValueChanged={onCellValueChanged}
          onCellKeyDown={onCellKeyDown}
          stopEditingWhenCellsLoseFocus
          // About ten columns: render them all, so the status of a row is always in the page. Rows stay virtualised.
          suppressColumnVirtualisation
          singleClickEdit={false}
          tooltipShowDelay={400}
          // Below the cell, so a tooltip never hides the row above it (a group name, say).
          tooltipPosition="bottom-start"
          // Rows appear in place: sliding rows overlap while a search swaps most of them.
          animateRows={false}
          rowClassRules={ROW_CLASSES}
          noRowsOverlayComponent={NoMatches}
          noRowsOverlayComponentParams={{ text: noRowsText }}
          onGridReady={edge.update}
          onBodyScroll={edge.update}
          onGridSizeChanged={edge.update}
          onDisplayedColumnsChanged={edge.update}
          onColumnResized={edge.update}
        />
        {/* More columns to the right: a shadow at the edge of the scrolling columns, beside the pinned one. */}
        <div
          aria-hidden
          className={cn("pointer-events-none absolute inset-y-px w-10 bg-gradient-to-l from-slate-900/[0.08] to-transparent transition-opacity", edge.more ? "opacity-100" : "opacity-0")}
          style={{ right: edge.pinnedRight }}
        />
      </div>
    </TreeContext.Provider>
  );
}

/**
 * Whether the scrolling columns go on past the right edge of the grid, and how wide the pinned right columns are.
 * The grid's own scroll bar hides on most laptops until used, so a shadow at the edge says there is more to see.
 */
function useRightEdge() {
  const [state, setState] = useState({ more: false, pinnedRight: 0 });
  const update = useCallback(({ api }: { api: GridApi<BoqRow> }) => {
    if (api.isDestroyed()) return;
    const centre = api.getDisplayedCenterColumns().reduce((sum, c) => sum + c.getActualWidth(), 0);
    const pinnedRight = api.getDisplayedRightColumns().reduce((sum, c) => sum + c.getActualWidth(), 0);
    const { right } = api.getHorizontalPixelRange();
    const next = { more: centre - right > 1, pinnedRight };
    setState((s) => (s.more === next.more && s.pinnedRight === next.pinnedRight ? s : next));
  }, []);
  return { ...state, update };
}

/** Rows with children stand out a little, top-level ones a little more (styles.css). */
const ROW_CLASSES = {
  "boq-group-top": (p: { data?: BoqRow }) => !!p.data && !p.data.isLeaf && p.data.depth === 0,
  "boq-group": (p: { data?: BoqRow }) => !!p.data && !p.data.isLeaf && p.data.depth > 0,
};

/** Search box, and expand all / collapse all, for the toolbar above the grid. */
export function TreeToolbar({ tree, search, onSearch, total }: { tree: TreeRows<BoqRow>; search: string; onSearch: (s: string) => void; total: number }) {
  // With a search only: a filter on its own says what it shows in its chip.
  const found = tree.query ? (tree.matches?.size ?? null) : null;
  return (
    <>
      {found !== null && (
        <span className="tabular text-[0.8125rem] text-muted" aria-live="polite">
          {formatCount(found)} of {formatCount(total)} match
        </span>
      )}
      <div className="relative">
        <Search className="pointer-events-none absolute left-3 top-3 size-4 text-muted" />
        <Input value={search} onChange={(e) => onSearch(e.target.value)} placeholder="Search code or description" className="w-72 pl-9 pr-9" aria-label="Search code or description" />
        {search && (
          <button type="button" className="absolute right-2.5 top-2.5 grid size-5 place-items-center rounded text-muted hover:bg-slate-100 hover:text-ink" aria-label="Clear search" onClick={() => onSearch("")}>
            <X className="size-4" />
          </button>
        )}
      </div>
      <div className="flex items-center rounded-lg border border-line bg-white p-0.5">
        <Button size="sm" variant="ghost" className="h-7 px-2.5" disabled={tree.allExpanded} onClick={tree.expandAll}>
          <ChevronsUpDown className="size-4" /> Expand all
        </Button>
        <Button size="sm" variant="ghost" className="h-7 px-2.5" disabled={tree.allCollapsed} onClick={tree.collapseAll}>
          <ChevronsDownUp className="size-4" /> Collapse all
        </Button>
      </div>
    </>
  );
}
