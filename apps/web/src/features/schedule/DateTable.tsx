import type { DateSpan } from "@pmis/shared";
import { ChevronDown, ChevronRight } from "lucide-react";
import { type ReactNode, useMemo, useState } from "react";
import { Button, Input } from "@/components/ui";
import { cn } from "@/lib/cn";
import { formatCount } from "@/lib/format";
import { useLabels } from "@/lib/labels";
import type { DateRow } from "./boq-schedule-dates";

/** Rows drawn at once: each holds two date fields, and a schedule may hold thousands. */
const PAGE = 200;

/** Activities in outline order with a start and an end to edit; a summary's dates change everything under it. */
export function DateTable({
  rows,
  spans,
  problems,
  columns,
  period,
  onChange,
  badge,
  codeOf,
}: {
  rows: readonly DateRow[];
  /** Every row's dates, in the order of `rows`. */
  spans: readonly DateSpan[];
  /** What is wrong with rows' dates, by code. */
  problems: ReadonlyMap<string, string>;
  columns: [start: string, finish: string];
  /** The overall dates the fields stay inside, where there are any. */
  period?: DateSpan;
  onChange: (index: number, field: keyof DateSpan, value: string) => void;
  badge?: (index: number) => ReactNode;
  /** The code people see, where it is not the row's own. */
  codeOf?: (index: number) => string;
}) {
  const L = useLabels();
  // A long list opens folded at its groups.
  const [folded, setFolded] = useState<ReadonlySet<string>>(() => new Set(rows.length > PAGE ? rows.filter((r) => r.isSummary).map((r) => r.code) : []));
  const [limit, setLimit] = useState(PAGE);
  const visible = useMemo(() => {
    const hidden = new Set<string>();
    return rows.flatMap((r, i) => {
      if (r.parent !== null && (folded.has(r.parent) || hidden.has(r.parent))) {
        hidden.add(r.code);
        return [];
      }
      return [i];
    });
  }, [rows, folded]);
  const toggle = (code: string) =>
    setFolded((s) => {
      const n = new Set(s);
      if (!n.delete(code)) n.add(code);
      return n;
    });
  return (
    <div className="space-y-4">
      <div className="overflow-x-auto rounded-xl border border-line">
        <table className="w-full text-sm" aria-label={L("activity", "many")}>
          <thead>
            <tr className="border-b border-line text-left text-[0.8125rem] text-muted">
              <th className="px-4 py-2.5 font-semibold">{L("activity")}</th>
              <th className="w-44 px-3 py-2.5 font-semibold">{columns[0]}</th>
              <th className="w-44 px-3 py-2.5 font-semibold">{columns[1]}</th>
            </tr>
          </thead>
          <tbody>
            {visible.slice(0, limit).map((i) => {
              const r = rows[i]!;
              const problem = problems.get(r.code);
              const field = (f: keyof DateSpan, word: string) => (
                <Input
                  type="date"
                  className={cn("h-9 text-sm", problem && "border-bad")}
                  aria-label={`${word} of ${r.code} ${r.name}`}
                  aria-invalid={!!problem}
                  title={problem ?? (r.isSummary ? `Changes everything under ${r.name}` : undefined)}
                  value={spans[i]![f]}
                  min={period?.start}
                  max={period?.finish}
                  onChange={(e) => onChange(i, f, e.target.value)}
                />
              );
              return (
                <tr key={r.code} aria-label={r.name} className={cn("border-b border-line last:border-b-0", r.isSummary && "bg-slate-50/70")}>
                  <td className="max-w-0 px-4 py-2">
                    <div className="flex min-w-0 items-center gap-2" style={{ paddingLeft: r.depth * 20 }}>
                      {r.isSummary ? (
                        <button type="button" onClick={() => toggle(r.code)} className="rounded p-0.5 text-muted hover:bg-slate-200" aria-label={`${folded.has(r.code) ? "Expand" : "Collapse"} ${r.name}`}>
                          {folded.has(r.code) ? <ChevronRight className="size-4" /> : <ChevronDown className="size-4" />}
                        </button>
                      ) : (
                        <span className="w-5 shrink-0" />
                      )}
                      <span className="tabular shrink-0 text-[0.8125rem] text-muted">{codeOf?.(i) ?? r.code}</span>
                      <span className={cn("min-w-0 truncate", r.isSummary && "font-semibold")} title={r.name}>
                        {r.name}
                      </span>
                      {badge?.(i)}
                    </div>
                  </td>
                  <td className="px-3 py-2">{field("start", "Start")}</td>
                  <td className="px-3 py-2">{field("finish", "End")}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {visible.length > limit && (
        <Button size="sm" onClick={() => setLimit((n) => n + PAGE)}>
          Show more ({formatCount(visible.length - limit)} left)
        </Button>
      )}
    </div>
  );
}
