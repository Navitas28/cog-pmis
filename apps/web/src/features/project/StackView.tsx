import { Link } from "@tanstack/react-router";
import { aiVarianceLevel, type Settings } from "@pmis/shared";
import { type ReactNode, useMemo } from "react";
import { aiVarianceText } from "@/lib/ai-variance";
import { cn } from "@/lib/cn";
import { formatPercent } from "@/lib/format";
import { inSentence, useLabels } from "@/lib/labels";
import type { LocationProgress } from "@/lib/types";
import { progressColor, progressLegend } from "./progress-colors";

/**
 * Stack view (domain model 18, buildings): one column per column node (a tower), its level nodes (floors) stacked
 * bottom-up and coloured by value-weighted progress. Node types come from the vertical pack, never hardcoded.
 * A level is marked behind plan past the project's delayed threshold, the same one that sets project status.
 * A column's name opens the 3D view focused on that column.
 */
export function StackView({
  projectId,
  locations,
  column,
  level,
  settings,
}: {
  projectId: string;
  locations: LocationProgress[];
  column: string;
  level: string;
  settings: Pick<Settings, "aiVarianceThresholdPts" | "statusDelayedPts">;
}) {
  const behindPts = settings.statusDelayedPts;
  const aiPts = settings.aiVarianceThresholdPts;
  const L = useLabels();
  const columns = useMemo(() => {
    const children = new Map<string | null, LocationProgress[]>();
    for (const l of locations) children.set(l.parentId, [...(children.get(l.parentId) ?? []), l]);
    const levelsUnder = (id: string): LocationProgress[] => (children.get(id) ?? []).flatMap((c) => (c.nodeType === level ? [c] : levelsUnder(c.id)));
    return locations
      .filter((l) => l.nodeType === column)
      .sort((a, b) => a.sort - b.sort || a.name.localeCompare(b.name, undefined, { numeric: true }))
      .map((c) => ({ node: c, levels: levelsUnder(c.id).sort((a, b) => b.sort - a.sort || b.name.localeCompare(a.name, undefined, { numeric: true })) }))
      .filter((c) => c.levels.length > 0);
  }, [locations, column, level]);

  if (!columns.length) {
    return <p className="py-8 text-center text-sm text-muted">{`Add ${inSentence(L(level, "many"))} under a ${inSentence(L(column))} to see the stack.`}</p>;
  }
  return (
    <div>
      <div className="flex flex-wrap items-end gap-8">
        {columns.map(({ node, levels }) => (
          <div key={node.id} className="w-[12.5rem]" aria-label={`${node.name} stack`}>
            <div className="space-y-1">
              {levels.map((f) => {
                const behind = f.percent !== null && f.plannedPercent !== null && f.plannedPercent - f.percent > behindPts + 1e-9;
                const aiFlag = f.ai !== null && aiVarianceLevel(f.ai.variance, settings) === "flag";
                const dark = (f.percent ?? 0) > 50;
                const title = [
                  `${node.name} · ${f.name}`,
                  f.percent === null ? "No work placed" : `Achieved ${formatPercent(f.percent)}`,
                  f.plannedPercent !== null ? `Planned ${formatPercent(f.plannedPercent)}` : null,
                  f.ai ? `AI ${formatPercent(f.ai.percent)} (reported ${formatPercent(f.ai.reportedPercent)} on the same work)` : null,
                ]
                  .filter(Boolean)
                  .join("\n");
                return (
                  <div
                    key={f.id}
                    title={title}
                    aria-label={`${f.name}: ${f.percent === null ? "no work" : formatPercent(f.percent)}`}
                    className={cn("relative flex h-8 items-center justify-between rounded-md px-3 text-[0.8125rem]", behind && "ring-2 ring-inset ring-amber-400")}
                    style={{ background: progressColor(f.percent) }}
                  >
                    <span className={cn("truncate font-medium", dark ? "text-white" : "text-ink")}>{f.name}</span>
                    <span className={cn("tabular flex items-center gap-1.5", dark ? "text-white" : "text-ink")}>
                      {aiFlag && <AiMark title={aiVarianceText(f.ai!.variance, L("site_team", "short"))} />}
                      {f.percent === null ? "-" : `${Math.round(f.percent)}%`}
                    </span>
                  </div>
                );
              })}
            </div>
            <div className="mt-2 h-1.5 rounded-full bg-slate-300" />
            <p className="mt-2 text-center text-sm font-semibold">
              <Link
                to="/projects/$projectId/space"
                params={{ projectId }}
                search={{ node: node.id }}
                title={`Open ${node.name} in 3D`}
                className="rounded px-1 underline-offset-4 transition-colors hover:text-brand-700 hover:underline focus-visible:outline-2 focus-visible:outline-brand-500"
              >
                {node.name}
              </Link>
            </p>
            <p className="text-center text-xs text-muted">{node.percent === null ? "-" : `${formatPercent(node.percent)} done`}</p>
          </div>
        ))}
      </div>
      <Legend extra={[{ swatch: <span className="size-3 rounded-sm ring-2 ring-inset ring-amber-400" />, label: `More than ${behindPts} pts behind plan` }, { swatch: <AiMark />, label: `Reported and AI differ by ${aiPts}+ pts` }]} />
    </div>
  );
}

export function Legend({ extra = [] }: { extra?: { swatch: ReactNode; label: string }[] }) {
  const L = useLabels();
  return (
    <div className="mt-5 flex flex-wrap items-center gap-x-5 gap-y-2 text-[0.8125rem] text-muted">
      {progressLegend(L).map((l) => (
        <span key={l.label} className="inline-flex items-center gap-1.5">
          <span className="size-3 rounded-sm" style={{ background: l.color }} />
          {l.label}
        </span>
      ))}
      {extra.map((e) => (
        <span key={e.label} className="inline-flex items-center gap-1.5">
          {e.swatch}
          {e.label}
        </span>
      ))}
    </div>
  );
}

function AiMark({ title }: { title?: string }) {
  return (
    <span title={title} className="rounded bg-white px-1 text-[10px] font-bold leading-4 text-ai ring-1 ring-ai/30">
      AI
    </span>
  );
}
