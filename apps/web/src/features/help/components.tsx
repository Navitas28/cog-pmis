import { HELP_CHECKLIST_STATUSES, type HelpChecklistStatus } from "@pmis/shared";
import { LifeBuoy } from "lucide-react";
import { Page } from "@/components/Page";
import { EmptyState, type TileTone } from "@/components/ui";
import { cn } from "@/lib/cn";
import { type StatusCounts, STATUS_STYLE, STATUS_TITLES } from "./help-model";

/** A link drawn as the app's outlined pill action. */
export const pillLinkClass =
  "inline-flex h-10 items-center gap-2 rounded-full border border-line bg-white px-4 text-[0.9375rem] font-medium text-brand-600 hover:border-brand-200 hover:bg-brand-50";

/** In place of a help screen for anyone outside a test company (the API answers them 404 too). */
export function HelpUnavailable() {
  return (
    <Page title="Help">
      <EmptyState icon={LifeBuoy} title="Help is not available" body="The guides and the test checklist are only for test companies." />
    </Page>
  );
}

/** The order statuses read in summaries: done first, then what needs attention, then what is left. */
export const SUMMARY_ORDER: HelpChecklistStatus[] = ["passed", "failed", "blocked", "not_started"];

export const STATUS_TILE: Record<HelpChecklistStatus, TileTone> = { passed: "mint", failed: "peach", blocked: "peach", not_started: "lavender" };

/** One bar split by status, in the status colours; each part's size is its share of the steps. */
export function StatusBar({ counts, className }: { counts: StatusCounts; className?: string }) {
  const total = HELP_CHECKLIST_STATUSES.reduce((n, s) => n + counts[s], 0);
  const label = SUMMARY_ORDER.map((s) => `${counts[s]} ${STATUS_TITLES[s].toLowerCase()}`).join(", ");
  return (
    <div role="img" aria-label={label} title={label} className={cn("flex h-2.5 w-full gap-0.5 overflow-hidden rounded-full bg-slate-100", className)}>
      {total > 0 &&
        SUMMARY_ORDER.filter((s) => s !== "not_started" && counts[s] > 0).map((s) => (
          <div key={s} className={cn("h-full first:rounded-l-full last:rounded-r-full", STATUS_STYLE[s].cell)} style={{ width: `${(counts[s] / total) * 100}%` }} />
        ))}
    </div>
  );
}

/** A status name with its dot, for legends. */
export function StatusLegend({ className }: { className?: string }) {
  return (
    <div className={cn("flex flex-wrap items-center gap-x-4 gap-y-1 text-[0.8125rem] text-muted", className)}>
      {SUMMARY_ORDER.map((s) => (
        <span key={s} className="inline-flex items-center gap-1.5">
          <span className={cn("size-2.5 rounded-sm", STATUS_STYLE[s].cell, s === "not_started" && "ring-1 ring-inset ring-slate-300")} aria-hidden />
          {STATUS_TITLES[s]}
        </span>
      ))}
    </div>
  );
}
