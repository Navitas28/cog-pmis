import type { AssistantTable } from "@pmis/shared";
import { formatDate } from "@/lib/format";

type Cell = AssistantTable["rows"][number][number];

/** A cell as people read it: Indian digit grouping and dates in words. */
export function formatCell(v: Cell | undefined): string {
  if (v === null || v === undefined) return "-";
  if (typeof v === "number") return v.toLocaleString("en-IN", { maximumFractionDigits: 2 });
  if (typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v)) return formatDate(v);
  return String(v);
}

/** The table as CSV. Text that a spreadsheet would run as a formula is kept as text: names and notes are typed by people. */
export function toCsv(t: AssistantTable): string {
  const cell = (v: Cell) => {
    let s = v === null ? "" : String(v);
    if (typeof v === "string" && /^[=+\-@\t\r]/.test(s)) s = `'${s}`;
    return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return [t.columns, ...t.rows].map((r) => r.map(cell).join(",")).join("\r\n");
}

export function downloadCsv(t: AssistantTable) {
  // The mark at the start makes Excel read it as UTF-8.
  const url = URL.createObjectURL(new Blob(["\uFEFF", toCsv(t)], { type: "text/csv;charset=utf-8" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = `${t.title.replace(/[^\w -]+/g, "").trim() || "table"}.csv`;
  a.click();
  URL.revokeObjectURL(url);
}
