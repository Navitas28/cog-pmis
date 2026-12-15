import type { HelpChecklistStatus, HelpGuideSummary } from "@pmis/shared";
import { Link, useMatches } from "@tanstack/react-router";
import { BookOpen, ChevronRight, CircleHelp } from "lucide-react";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { cn } from "@/lib/cn";
import { STATUS_STYLE, STATUS_TITLES, stepsForRoute } from "./help-model";
import { useChecklist, useGuides, useHelpEnabled, useHelpRoutes } from "./hooks";

/** The full path of the route on screen (`/projects/$projectId/boq`), as the guides' `routes` name it. */
export function useCurrentRoutePath(): string | undefined {
  return useMatches({ select: (matches) => matches[matches.length - 1]?.fullPath });
}

/** The step guides for the page on screen; empty for everyone outside a test company. */
export function usePageSteps(): HelpGuideSummary[] {
  const enabled = useHelpEnabled();
  const path = useCurrentRoutePath();
  const routes = useHelpRoutes();
  const guides = useGuides();
  return enabled ? stepsForRoute(routes.data, guides.data, path) : [];
}

/**
 * The contextual "?" in a page header: opens the test steps written for this page. Shown only to users of a test
 * company, and only on a page a step names (ADR 0029). `trigger` draws a different button (the 3D view's pill bar).
 */
export function GuideButton({ trigger }: { trigger?: (props: { open: boolean; onToggle: () => void; count: number }) => ReactNode }) {
  const steps = usePageSteps();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => ref.current && !ref.current.contains(e.target as Node) && setOpen(false);
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  if (steps.length === 0) return null;
  const onToggle = () => setOpen((o) => !o);
  return (
    <div ref={ref} className="pointer-events-auto relative">
      {trigger ? (
        trigger({ open, onToggle, count: steps.length })
      ) : (
        <button
          type="button"
          onClick={onToggle}
          aria-label="Test guide for this page"
          title="Test guide for this page"
          aria-expanded={open}
          aria-haspopup="dialog"
          data-testid="page-guide-button"
          className={cn(
            "grid size-11 place-items-center rounded-full border border-line bg-white text-slate-600 transition-colors hover:border-brand-200 hover:text-brand-600",
            open && "border-brand-200 text-brand-600",
          )}
        >
          <CircleHelp className="size-5" strokeWidth={1.75} />
        </button>
      )}
      {open && <GuideStepsPanel steps={steps} onNavigate={() => setOpen(false)} />}
    </div>
  );
}

/** The popover of the "?": each step for this page with the tester's own status, and a way to every guide. */
export function GuideStepsPanel({ steps, onNavigate }: { steps: HelpGuideSummary[]; onNavigate?: () => void }) {
  const checklist = useChecklist();
  const statusOf = new Map(checklist.data?.entries.map((e) => [e.stepId, e.status]));
  return (
    <div
      role="dialog"
      aria-label="Test guide for this page"
      data-testid="page-guide-panel"
      className="absolute right-0 top-full z-30 mt-2 w-[23rem] overflow-hidden rounded-2xl border border-line bg-white text-left shadow-xl shadow-slate-900/10"
    >
      <div className="border-b border-line px-5 py-3.5">
        <p className="font-semibold text-ink">Test guide for this page</p>
        <p className="mt-0.5 text-[0.8125rem] text-muted">{steps.length === 1 ? "1 step checks this page" : `${steps.length} steps check this page`}</p>
      </div>
      <ul className="max-h-[24rem] overflow-y-auto p-1.5">
        {steps.map((s) => (
          <li key={s.slug}>
            <Link
              to="/help/$slug"
              params={{ slug: s.slug }}
              onClick={onNavigate}
              className="group flex items-center gap-3 rounded-xl px-3 py-2.5 transition-colors hover:bg-slate-50"
            >
              <StepIdChip stepId={s.stepId!} />
              <span className="min-w-0 flex-1">
                <span className="line-clamp-2 block text-sm font-medium text-ink">{s.title}</span>
                <StatusLine status={statusOf.get(s.stepId!) ?? "not_started"} />
              </span>
              <ChevronRight className="size-4 shrink-0 text-slate-400 group-hover:text-brand-600" />
            </Link>
          </li>
        ))}
      </ul>
      <div className="border-t border-line px-2 py-2">
        <Link to="/help" onClick={onNavigate} className="flex items-center justify-center gap-2 rounded-xl px-3 py-2 text-[0.8125rem] font-medium text-brand-600 hover:bg-brand-50">
          <BookOpen className="size-4" /> All guides
        </Link>
      </div>
    </div>
  );
}

/** A step id in a small violet chip ("05"). */
export function StepIdChip({ stepId, className }: { stepId: string; className?: string }) {
  return <span className={cn("tabular grid h-7 min-w-9 shrink-0 place-items-center rounded-lg bg-brand-50 px-1.5 text-[0.8125rem] font-semibold text-brand-700", className)}>{stepId}</span>;
}

/** A status as a coloured dot and its name. */
export function StatusLine({ status, className }: { status: HelpChecklistStatus; className?: string }) {
  return (
    <span className={cn("mt-0.5 flex items-center gap-1.5 text-[0.8125rem] text-muted", className)}>
      <span className={cn("size-2 shrink-0 rounded-full", STATUS_STYLE[status].dot)} aria-hidden />
      {STATUS_TITLES[status]}
    </span>
  );
}
