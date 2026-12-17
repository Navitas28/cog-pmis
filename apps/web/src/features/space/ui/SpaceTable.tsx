import { ArrowDown, ArrowUp, ArrowUpDown } from "lucide-react";
import { type KeyboardEvent, type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { cn } from "@/lib/cn";
import { formatPercent } from "@/lib/format";
import { inSentence, useLabels } from "@/lib/labels";
import { signedPoints } from "./panel-rows";
import type { SpaceTableRow } from "./table-rows";

export type { SpaceTableRow } from "./table-rows";

export interface SpaceTableProps {
  /** Every node with its figures at the frame shown (spaceTableRows), in tree order. */
  rows: SpaceTableRow[];
  selectedId: string | null;
  onSelect: (nodeId: string) => void;
  /** Says which date the figures are at, for the caption: "As of 31 Dec 2026". */
  caption?: ReactNode;
  className?: string;
}

type SortKey = "tree" | "name" | "percent" | "plannedPercent" | "variance" | "ai";
type Sort = { key: SortKey; dir: 1 | -1 };

const COLUMNS: { key: Exclude<SortKey, "tree">; label: string; numeric: boolean }[] = [
  { key: "name", label: "Name", numeric: false },
  { key: "percent", label: "Reported", numeric: true },
  { key: "plannedPercent", label: "Planned", numeric: true },
  { key: "variance", label: "Variance", numeric: true },
  { key: "ai", label: "AI", numeric: true },
];

/**
 * Every node with its figures at the frame shown, so colour and 3D are never the only way to read them. In tree order
 * (indented) until a column header sorts it; a sorted column sorts again the other way, a third time back to tree order.
 * Sorted, a row also names its parent, so "Floor 9" of one tower reads apart from "Floor 9" of another.
 * A row selects its node by click, Enter or Space; the selected row is scrolled into view when the 3D selection moves.
 */
export function SpaceTable({ rows, selectedId, onSelect, caption, className }: SpaceTableProps): ReactNode {
  const L = useLabels();
  const [sort, setSort] = useState<Sort>({ key: "tree", dir: 1 });
  const sorted = useMemo(() => {
    if (sort.key === "tree") return rows;
    const k = sort.key;
    return [...rows].sort((a, b) => {
      if (k === "name") return sort.dir * (a.name.localeCompare(b.name, undefined, { numeric: true }) || (a.parent ?? "").localeCompare(b.parent ?? "", undefined, { numeric: true }));
      // Rows without a figure go last whichever way.
      const x = a[k];
      const y = b[k];
      if (x === null || y === null) return x === y ? 0 : x === null ? 1 : -1;
      return sort.dir * (x - y);
    });
  }, [rows, sort]);
  const toggle = (key: Exclude<SortKey, "tree">) =>
    setSort((s) =>
      s.key !== key
        ? { key, dir: key === "name" ? 1 : -1 }
        : s.dir === (key === "name" ? 1 : -1)
          ? { key, dir: s.dir === 1 ? -1 : 1 }
          : { key: "tree", dir: 1 },
    );

  const body = useRef<HTMLTableSectionElement>(null);
  useEffect(() => {
    if (!selectedId) return;
    body.current?.querySelector(`[data-id="${CSS.escape(selectedId)}"]`)?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }, [selectedId]);

  const onRowKey = (e: KeyboardEvent<HTMLTableRowElement>, id: string) => {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      onSelect(id);
    } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      const next = (e.key === "ArrowDown" ? e.currentTarget.nextElementSibling : e.currentTarget.previousElementSibling) as HTMLElement | null;
      next?.focus();
    }
  };

  return (
    <div className={cn("overflow-auto rounded-2xl bg-white shadow-sm ring-1 ring-black/5", className)}>
      <table className="w-full border-separate border-spacing-0 text-[0.8125rem]">
        <caption className="sr-only">
          {L("location", "many")} and their figures{caption ? "; " : ""}
          {caption}
        </caption>
        <thead className="sticky top-0 z-10 bg-white/95 backdrop-blur">
          <tr>
            {COLUMNS.map((c) => {
              const active = sort.key === c.key;
              const Icon = !active ? ArrowUpDown : sort.dir === 1 ? ArrowUp : ArrowDown;
              return (
                <th
                  key={c.key}
                  scope="col"
                  aria-sort={active ? (sort.dir === 1 ? "ascending" : "descending") : "none"}
                  className={cn("border-b border-line px-3 py-2.5 font-medium text-muted first:pl-4 last:pr-4", c.numeric ? "text-right" : "text-left")}
                >
                  <button
                    type="button"
                    onClick={() => toggle(c.key)}
                    className={cn(
                      "group inline-flex items-center gap-1 rounded transition-colors hover:text-ink focus-visible:outline-2 focus-visible:outline-brand-500",
                      active && "text-ink",
                      c.numeric && "flex-row-reverse",
                    )}
                  >
                    {c.label}
                    <Icon className={cn("size-3", active ? "text-brand-600" : "text-slate-300 group-hover:text-slate-400")} aria-hidden />
                  </button>
                </th>
              );
            })}
          </tr>
        </thead>
        <tbody ref={body}>
          {sorted.map((r) => {
            const selected = r.id === selectedId;
            return (
              <tr
                key={r.id}
                data-id={r.id}
                tabIndex={0}
                aria-current={selected || undefined}
                onClick={() => onSelect(r.id)}
                onKeyDown={(e) => onRowKey(e, r.id)}
                className={cn(
                  "cursor-pointer outline-none transition-colors focus-visible:bg-brand-50/70",
                  selected ? "bg-brand-50 [&>td:first-child]:shadow-[inset_3px_0_0_var(--color-brand-600)]" : "hover:bg-slate-50",
                )}
              >
                <td
                  className="max-w-0 border-b border-line/70 py-2 pl-4 pr-3"
                  style={sort.key === "tree" ? { paddingLeft: `${1 + r.depth * 0.875}rem` } : undefined}
                >
                  <div className="flex min-w-0 items-center gap-2">
                    {selected && <span className="sr-only">Selected: </span>}
                    {r.color && <span className="size-3 shrink-0 rounded-[4px] ring-1 ring-inset ring-black/10" style={{ background: r.color }} aria-hidden />}
                    <span className={cn("truncate", selected ? "font-semibold text-brand-700" : "font-medium text-ink")} title={r.name}>
                      {r.name}
                    </span>
                    {sort.key !== "tree" && r.parent && (
                      <span className="min-w-0 truncate text-xs text-muted" title={r.parent}>
                        <span className="sr-only">in </span>
                        {r.parent}
                      </span>
                    )}
                    <span className="hidden shrink-0 text-xs text-slate-400 xl:inline">{L(r.nodeType)}</span>
                  </div>
                </td>
                <td className="w-[6.5rem] border-b border-line/70 px-3 py-2 text-right">
                  <div className="flex items-center justify-end gap-2">
                    <span className="hidden h-1 w-8 overflow-hidden rounded-full bg-brand-100 sm:block" aria-hidden>
                      <span className="block h-full rounded-full bg-brand-600" style={{ width: `${r.percent ?? 0}%` }} />
                    </span>
                    <span className="tabular w-11 text-ink">{formatPercent(r.percent)}</span>
                  </div>
                </td>
                <td className="tabular w-[5rem] border-b border-line/70 px-3 py-2 text-right text-muted">{formatPercent(r.plannedPercent)}</td>
                <td
                  className={cn(
                    "tabular w-[5.5rem] border-b border-line/70 px-3 py-2 text-right",
                    r.behind ? "font-medium text-warn" : r.variance !== null && r.variance >= 0 ? "text-ok" : "text-muted",
                  )}
                >
                  {r.variance === null ? "-" : signedPoints(r.variance)}
                  {r.behind && <span className="sr-only"> {inSentence(L("behind_plan"))}</span>}
                </td>
                <td className="tabular w-[4.5rem] border-b border-line/70 py-2 pl-3 pr-4 text-right text-ai">
                  {r.ai === null ? <span className="text-slate-300">-</span> : formatPercent(r.ai, 0)}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
