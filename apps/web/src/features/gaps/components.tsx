import { type DataGap, GAP_ACTION_TEXT, type GapArea } from "@pmis/shared";
import { Link } from "@tanstack/react-router";
import { ChevronRight, OctagonAlert, TriangleAlert } from "lucide-react";
import { type ReactNode, useSyncExternalStore } from "react";
import { Button } from "@/components/ui";
import { Modal } from "@/components/overlay";
import { useProjectId } from "@/features/project/useProject";
import { cn } from "@/lib/cn";
import { gapConflicts } from "@/lib/gap-conflicts";
import { useLabels, withLabels } from "@/lib/labels";
import { useDataGaps, useMoneyPartial } from "./hooks";

/** Pill link to the screen and filter where a gap is fixed (fix.path is below /projects/:projectId). */
export function GapFixLink({ gap, onClick }: { gap: DataGap; onClick?: () => void }) {
  const projectId = useProjectId();
  return (
    <Link
      // fix.path comes from the gap rule catalogue, always a page of the project.
      to={`/projects/$projectId${gap.fix.path}` as "/projects/$projectId"}
      params={{ projectId }}
      search={gap.fix.search as never}
      onClick={onClick}
      className="inline-flex h-8 shrink-0 items-center gap-1 whitespace-nowrap rounded-full border border-line bg-white pl-3 pr-2 text-[0.8125rem] font-medium text-brand-600 transition-colors hover:border-brand-200 hover:bg-brand-50"
    >
      {gap.fix.label}
      <ChevronRight className="size-4" />
    </Link>
  );
}

function GapRow({ gap, onFix }: { gap: DataGap; onFix?: () => void }) {
  const blocking = gap.severity === "blocking";
  const Icon = blocking ? OctagonAlert : TriangleAlert;
  return (
    <li className="flex items-center gap-3 py-2.5 first:pt-0 last:pb-0">
      <Icon className={cn("size-[1.125rem] shrink-0", blocking ? "text-bad" : "text-warn")} aria-hidden />
      <span className="min-w-0 flex-1 text-[0.9375rem] text-ink">{gap.message}</span>
      <GapFixLink gap={gap} onClick={onFix} />
    </li>
  );
}

/**
 * What the project is missing that this screen depends on (ADR 0026): one row per open gap, blocking first, each with
 * its fix link. Shows nothing while there are no gaps.
 */
export function DataGapBanner({ area }: { area: GapArea }) {
  const { data: gaps } = useDataGaps(area);
  if (!gaps?.length) return null;
  const blocking = gaps.some((g) => g.severity === "blocking");
  return (
    <section aria-label="Missing data" className={cn("rounded-xl px-5 py-3.5", blocking ? "bg-tile-peach" : "bg-amber-50/70")}>
      <ul className="divide-y divide-black/5">
        {gaps.map((g) => (
          <GapRow key={g.rule} gap={g} />
        ))}
      </ul>
    </section>
  );
}

/**
 * Marks a money total that leaves items out while an item has no rate or no quantity. Subtle: a small word after the
 * value, with the gaps in its tooltip.
 */
export function PartialMarker({ area }: { area: GapArea }) {
  const { partial, gaps } = useMoneyPartial(area);
  if (!partial) return null;
  return (
    <span title={gaps.map((g) => g.message).join("; ")} className="ml-1.5 align-middle text-[0.8125rem] font-medium text-warn">
      partial
    </span>
  );
}

/** Wraps a button disabled for gaps so its reason shows on hover (a disabled button gets no pointer events). */
export function GapBlockedHint({ reason, children }: { reason: string | null; children: ReactNode }) {
  if (!reason) return <>{children}</>;
  return (
    <span className="inline-flex" title={reason}>
      {children}
    </span>
  );
}

/**
 * The change the API just refused for data gaps, as a dialog listing the gaps with their fix links (in place of a plain
 * error toast). Mounted once in the app shell.
 */
export function GapConflictDialog() {
  const L = useLabels();
  const conflict = useSyncExternalStore(gapConflicts.subscribe, gapConflicts.current, gapConflicts.current);
  if (!conflict) return null;
  return (
    <Modal
      open
      onClose={gapConflicts.dismiss}
      title="Fix these first"
      subtitle={withLabels(`To ${GAP_ACTION_TEXT[conflict.action]}, first fix these:`, L)}
      footer={
        <Button variant="primary" onClick={gapConflicts.dismiss}>
          OK
        </Button>
      }
    >
      <ul className="divide-y divide-line">
        {conflict.gaps.map((g) => (
          <GapRow key={g.rule} gap={g} onFix={gapConflicts.dismiss} />
        ))}
      </ul>
    </Modal>
  );
}
