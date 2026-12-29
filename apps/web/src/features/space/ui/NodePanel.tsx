import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import type { NodeSummary, Settings, VerticalKey } from "@pmis/shared";
import {
  AlertTriangle,
  ArrowUpRight,
  CalendarClock,
  ChevronRight,
  ClipboardList,
  EyeOff,
  type LucideIcon,
  MessageSquareText,
  PenLine,
  RotateCw,
  ScanEye,
  X,
} from "lucide-react";
import { type KeyboardEvent, type ReactNode, useRef, useState } from "react";
import { Modal } from "@/components/overlay";
import { Badge, Button, ErrorNote, PageLoading } from "@/components/ui";
import { useAccess } from "@/features/auth/session";
import { useThread } from "@/features/collaboration/hooks";
import { designDerivedUrl, DesignStatusBadge } from "@/features/design/design-ui";
import type { DesignNodeFile } from "@/features/design/types";
import { NewTaskModal } from "@/features/collaboration/tasks-ui";
import { RecordProgressDrawer } from "@/features/progress/RecordProgressDrawer";
import { api } from "@/lib/api";
import { cn } from "@/lib/cn";
import { formatPercent } from "@/lib/format";
import { inSentence, useLabels } from "@/lib/labels";
import type { ProjectSummary } from "@/lib/types";
import { spaceKeys } from "../hooks/useSpace";
import { stepIn, usePresence } from "./motion";
import { type PanelTone, type PanelView, panelRows, type SectionState } from "./panel-rows";

export interface NodePanelProps {
  /** Whether the panel is shown; it slides in and out, so keep it mounted and flip this. */
  open: boolean;
  /** The selected node's summary (useSpaceNode); undefined while it loads or after an error. */
  summary: NodeSummary | undefined;
  loading: boolean;
  error: unknown;
  /** Asks for the summary again after an error. */
  onRetry?: () => void;
  projectId: string;
  vertical: VerticalKey;
  /** Company settings for the colour rules: delayed threshold and AI variance threshold. */
  settings: Pick<Settings, "statusDelayedPts" | "aiVarianceThresholdPts">;
  onClose: () => void;
  /** Placement over the 3D view; by default it floats at the right edge, top to bottom. */
  className?: string;
}

const TABS = ["progress", "boq", "schedule", "photon", "tasks"] as const;
/** The Drawings tab is added for a role that can see design files. */
const ALL_TABS = [...TABS, "drawings"] as const;
type Tab = (typeof ALL_TABS)[number];
const SLIDE_MS = 320;

/**
 * The side panel of the selected node: it slides in at the right of the 3D view, beside the selection (not a modal,
 * nothing else dims), with the node's path, its big figures (reported, planned, variance, AI), tabs for progress, BOQ,
 * schedule, Photon and tasks, and the actions record progress, comment and task. Sections the role may not see say so;
 * money shows only when the role sees it. Every figure is the same one the progress, BOQ and schedule screens show.
 */
export function NodePanel(props: NodePanelProps): ReactNode {
  const { open, className } = props;
  const { mounted, shown } = usePresence(open, SLIDE_MS);
  // The page may clear the selection as it closes the panel: the last summary stays while the panel slides out.
  const [kept, setKept] = useState(props.summary);
  if (props.summary && props.summary !== kept) setKept(props.summary);
  if (!mounted) return null;
  return (
    <aside
      data-label-obstacle
      aria-label="Selected location"
      className={cn(
        "pointer-events-auto absolute bottom-3 right-3 top-3 z-20 flex w-[min(30rem,calc(100%-1.5rem))] flex-col overflow-hidden rounded-2xl bg-white shadow-[0_18px_48px_-12px_rgb(15_23_42/0.28)] ring-1 ring-black/5",
        "transition-[transform,opacity] ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none",
        shown ? "translate-x-0 opacity-100" : "translate-x-[calc(100%+1.5rem)] opacity-0",
        className,
      )}
      style={{ transitionDuration: `${SLIDE_MS}ms` }}
    >
      <PanelBody {...props} summary={props.summary ?? (open ? undefined : kept)} />
    </aside>
  );
}

function PanelBody({ summary, loading, error, onRetry, projectId, vertical, settings, onClose }: NodePanelProps) {
  const L = useLabels();
  const { can } = useAccess();
  const [tab, setTab] = useState<Tab>("progress");
  const [recording, setRecording] = useState(false);
  const [tasking, setTasking] = useState(false);
  const setThread = useThread();
  const canDrawings = can("design", "view");
  const nodeId = summary?.node.id;
  const drawings = useQuery({
    queryKey: ["design-node", projectId, nodeId],
    queryFn: () => api.get<DesignNodeFile[]>(`/projects/${projectId}/design/files?node=${nodeId}`),
    enabled: canDrawings && !!nodeId,
  });

  if (!summary) {
    return (
      <>
        <Header onClose={onClose} />
        {loading || !error ? (
          <PanelSkeleton />
        ) : (
          <div className="flex flex-1 flex-col items-center justify-center px-8 text-center">
            <div className="mb-4 grid size-12 place-items-center rounded-full bg-red-50 text-bad">
              <AlertTriangle className="size-5" />
            </div>
            <p className="font-semibold text-ink">Could not load this {inSentence(L("location"))}</p>
            <p className="mt-1 text-sm text-muted">{error instanceof Error ? error.message : "Something went wrong"}</p>
            {onRetry && (
              <Button size="sm" className="mt-5" onClick={onRetry}>
                <RotateCw className="size-3.5" /> Try again
              </Button>
            )}
          </div>
        )}
      </>
    );
  }

  const view = panelRows(summary, {
    access: {
      boq: can("boq", "view"),
      schedule: can("schedule", "view"),
      observations: can("observations", "view"),
      hindrances: can("periods", "view"),
      comments: can("locations", "view"),
      allTasks: can("tasks", "view") && can("locations", "view"),
    },
    settings,
    siteLabel: L("site_team", "short"),
    label: L,
  });
  const node = summary.node;
  const counts: Record<Tab, number | null> = {
    progress: null,
    boq: view.boq.state === "ready" ? view.boq.rows.length : null,
    schedule: view.schedule.state === "ready" ? view.schedule.rows.length : null,
    photon: view.photon.state === "hidden" || view.photon.openCount === 0 ? null : view.photon.openCount,
    tasks: view.tasks.openTasks || null,
    drawings: drawings.data?.length || null,
  };
  const tabLabel: Record<Tab, string> = { progress: L("progress"), boq: L("boq"), schedule: L("schedule"), photon: "Photon", tasks: L("task", "many"), drawings: L("drawing", "many") };
  const canRecord = can("progress", "create");
  // A comment on the location needs to see locations, as its count does.
  const canComment = can("locations", "view");
  const comment = canComment ? () => setThread({ type: "location", id: node.id }) : undefined;

  return (
    <>
      <Header onClose={onClose}>
        <h2 className="truncate text-lg font-semibold leading-snug text-ink" title={node.name}>
          {node.name}
        </h2>
        <p className="mt-1 flex items-center gap-2 text-xs text-muted">
          <span className="rounded-full bg-brand-50 px-2 py-0.5 font-medium text-brand-700">{L(node.nodeType)}</span>
          <span className="tabular">{node.code}</span>
        </p>
      </Header>

      <div className="min-h-0 flex-1 overflow-y-auto">
        <Figures view={view} />
        <Tabs tab={tab} onTab={setTab} tabs={canDrawings ? ALL_TABS : TABS} labels={tabLabel} counts={counts} critical={view.schedule.critical} />
        <div role="tabpanel" id={`node-panel-${tab}`} aria-labelledby={`node-tab-${tab}`} className="px-5 pb-6 pt-4">
          {tab === "progress" && <ProgressTab view={view} summary={summary} />}
          {tab === "boq" && <BoqTab view={view} projectId={projectId} />}
          {tab === "schedule" && <ScheduleTab view={view} projectId={projectId} />}
          {tab === "photon" && <PhotonTab view={view} projectId={projectId} />}
          {tab === "tasks" && <TasksTab view={view} projectId={projectId} onComment={comment} />}
          {tab === "drawings" && <DrawingsTab projectId={projectId} files={drawings.data} loading={drawings.isLoading} error={drawings.error} />}
        </div>
      </div>

      <footer className="flex items-center gap-2 border-t border-line bg-white px-4 py-3">
        {canRecord && (
          <Button variant="primary" size="sm" className="flex-1 rounded-full" onClick={() => setRecording(true)}>
            <PenLine className="size-3.5" /> Record {inSentence(L("progress"))}
          </Button>
        )}
        {comment && (
          <Button variant="secondary" size="sm" className={cn("rounded-full", !canRecord && "flex-1")} onClick={comment}>
            <MessageSquareText className="size-3.5" /> {L("comment")}
            {!!view.tasks.comments && <span className="tabular text-muted">{view.tasks.comments}</span>}
          </Button>
        )}
        <Button variant="secondary" size="sm" className={cn("rounded-full", !canRecord && "flex-1")} onClick={() => setTasking(true)}>
          <ClipboardList className="size-3.5" /> {L("task")}
        </Button>
      </footer>

      {recording && <RecordProgressDrawer projectId={projectId} vertical={vertical} initialLocationId={node.id} onClose={() => setRecording(false)} />}
      {tasking && <TaskModal projectId={projectId} locationId={node.id} onClose={() => setTasking(false)} />}
    </>
  );
}

function Header({ onClose, children }: { onClose: () => void; children?: ReactNode }) {
  return (
    <header className="flex items-start gap-3 border-b border-line px-5 pb-4 pt-4">
      <div className="min-w-0 flex-1">{children}</div>
      <button
        type="button"
        onClick={onClose}
        aria-label="Close panel"
        className="-mr-1.5 -mt-0.5 rounded-lg p-1.5 text-muted transition-colors hover:bg-slate-100 hover:text-ink"
      >
        <X className="size-5" />
      </button>
    </header>
  );
}

/** The badge tone of an activity status; its words are the status's label key. */
const STATUS_TONE = { not_started: "neutral", in_progress: "brand", done: "ok" } as const;

const TONE_TEXT: Record<PanelTone, string> = { ok: "text-ok", warn: "text-warn", neutral: "text-ink" };

/** Reported, planned, variance and AI as four pastel tiles, the reported bar with the plan marker under them. */
function Figures({ view }: { view: PanelView }) {
  const L = useLabels();
  const { reported, planned, variance, ai } = view.figures;
  return (
    <section aria-label="Figures" className="px-5 pt-4">
      <dl className="grid grid-cols-2 gap-2.5">
        <Tile
          label="Reported"
          value={reported.text}
          className="bg-tile-lavender"
          sub={view.money ? `${view.money.achieved} of ${view.money.value}` : "weighted by value"}
        />
        <Tile label="Planned" value={planned.text} className="bg-tile-blue" sub="by today" />
        <Tile
          label="Variance"
          value={variance?.text ?? "-"}
          valueClass={variance ? TONE_TEXT[variance.tone] : undefined}
          className="bg-tile-peach"
          sub={variance ? (variance.points < 0 ? inSentence(L("behind_plan")) : variance.points > 0 ? inSentence(L("ahead_of_plan")) : inSentence(L("on_plan"))) : inSentence(L("no_plan"))}
        />
        <Tile
          label={L("ai_estimate")}
          value={ai?.text ?? "-"}
          valueClass={ai ? "text-ai" : undefined}
          className="bg-ai-soft/70"
          sub={ai?.note ?? "No estimate yet"}
          subClass={ai?.tone === "warn" ? "font-medium text-warn" : undefined}
        />
      </dl>
      <div className="mt-4" aria-hidden>
        <div className="relative h-2 rounded-full bg-brand-100">
          <div
            className="h-full rounded-full bg-gradient-to-r from-brand-500 to-brand-700 transition-[width] duration-500 ease-out"
            style={{ width: `${reported.percent ?? 0}%` }}
          />
          {planned.percent !== null && <div className="absolute -top-1 h-4 w-0.5 rounded-full bg-ink/70" style={{ left: `calc(${planned.percent}% - 1px)` }} />}
          {ai && (
            <div className="absolute -top-1 size-4 -translate-x-1/2 rounded-full border-2 border-white bg-ai shadow-sm" style={{ left: `${ai.percent}%` }} />
          )}
        </div>
        <div className="mt-2 flex items-center gap-4 text-[0.6875rem] text-muted">
          <span className="inline-flex items-center gap-1.5">
            <span className="h-1.5 w-3 rounded-full bg-brand-600" /> Reported
          </span>
          {planned.percent !== null && (
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2.5 w-0.5 rounded-full bg-ink/70" /> Planned
            </span>
          )}
          {ai && (
            <span className="inline-flex items-center gap-1.5">
              <span className="size-2 rounded-full bg-ai" /> AI
            </span>
          )}
        </div>
      </div>
    </section>
  );
}

function Tile({
  label,
  value,
  sub,
  className,
  valueClass,
  subClass,
}: {
  label: string;
  value: string;
  sub?: string;
  className?: string;
  valueClass?: string;
  subClass?: string;
}) {
  return (
    <div className={cn("min-w-0 rounded-xl px-3.5 py-3", className)}>
      <dt className="text-xs text-muted">{label}</dt>
      <dd className={cn("tabular mt-0.5 text-[1.375rem] font-semibold leading-tight text-ink", valueClass)}>{value}</dd>
      {sub && (
        <dd className={cn("mt-0.5 truncate text-[0.6875rem] text-muted", subClass)} title={sub}>
          {sub}
        </dd>
      )}
    </div>
  );
}

function Tabs({
  tab,
  onTab,
  tabs,
  labels,
  counts,
  critical,
}: {
  tab: Tab;
  tabs: readonly Tab[];
  onTab: (t: Tab) => void;
  labels: Record<Tab, string>;
  counts: Record<Tab, number | null>;
  critical: number;
}) {
  const refs = useRef<Partial<Record<Tab, HTMLButtonElement | null>>>({});
  const onKeyDown = (e: KeyboardEvent) => {
    const step = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
    if (!step) return;
    e.preventDefault();
    const next = stepIn(tabs, tab, step);
    onTab(next);
    refs.current[next]?.focus();
  };
  return (
    <div
      role="tablist"
      aria-label="Sections"
      onKeyDown={onKeyDown}
      className="sticky top-0 z-10 mt-5 flex gap-1 border-b border-line bg-white/95 px-4 backdrop-blur"
    >
      {tabs.map((t) => {
        const on = t === tab;
        return (
          <button
            key={t}
            ref={(el) => {
              refs.current[t] = el;
            }}
            id={`node-tab-${t}`}
            type="button"
            role="tab"
            aria-selected={on}
            aria-controls={`node-panel-${t}`}
            tabIndex={on ? 0 : -1}
            onClick={() => onTab(t)}
            className={cn(
              "relative -mb-px flex items-center gap-1.5 whitespace-nowrap border-b-2 px-2 pb-2.5 pt-1 text-[0.8125rem] font-medium transition-colors focus-visible:outline-2 focus-visible:outline-brand-500",
              on ? "border-brand-600 text-brand-700" : "border-transparent text-muted hover:text-ink",
            )}
          >
            {labels[t]}
            {counts[t] !== null && (
              <span
                className={cn(
                  "tabular rounded-full px-1.5 text-[0.6875rem] leading-4",
                  t === "schedule" && critical > 0 ? "bg-red-50 text-red-700" : on ? "bg-brand-100 text-brand-700" : "bg-slate-100 text-slate-600",
                )}
              >
                {counts[t]}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}

function ProgressTab({ view, summary }: { view: PanelView; summary: NodeSummary }) {
  const L = useLabels();
  const { ai } = view.figures;
  const p = summary.progress;
  return (
    <div className="space-y-5">
      {view.tasks.actions.length > 0 && (
        <div className="rounded-xl border border-amber-200 bg-amber-50/70 px-4 py-3">
          <p className="flex items-center gap-1.5 text-[0.8125rem] font-semibold text-amber-800">
            <AlertTriangle className="size-3.5" />{" "}
            {view.tasks.actions.length === 1 ? L("hindrance") : `${view.tasks.actions.length} ${inSentence(L("hindrance", "many"))}`} behind target
          </p>
          <p className="mt-1 text-[0.8125rem] text-amber-900/80">{view.tasks.actions[0]!.title}</p>
        </div>
      )}
      {view.money && (
        <Facts title="Value">
          <Fact label="Value of the work" value={view.money.value} />
          <Fact label="Done (value)" value={view.money.achieved} />
          <Fact label="Planned by today (value)" value={view.money.planned} />
          <Fact label="Still to do (value)" value={view.money.left} />
        </Facts>
      )}
      <Facts title={L("ai_estimate")}>
        {ai && p.ai ? (
          <>
            <Fact label="Photon estimate" value={<span className="text-ai">{ai.text}</span>} />
            <Fact label="Reported on the same work" value={formatPercent(p.ai.reportedPercent)} />
            <Fact wide label="Difference" value={<span className={TONE_TEXT[ai.tone]}>{ai.note}</span>} />
          </>
        ) : (
          <Fact wide label="Photon" value={<span className="text-muted">No estimate for this {inSentence(L("location"))} yet.</span>} />
        )}
      </Facts>
    </div>
  );
}

function BoqTab({ view, projectId }: { view: PanelView; projectId: string }) {
  const L = useLabels();
  const { boq } = view;
  if (boq.state !== "ready") return <SectionNote state={boq.state} icon={ClipboardList} what={L("allocation", "many")} />;
  return (
    <div>
      <table className="w-full text-[0.8125rem]">
        <caption className="sr-only">{L("allocation", "many")}</caption>
        <thead>
          <tr className="text-left text-[0.6875rem] uppercase tracking-wide text-slate-400">
            <th scope="col" className="pb-2 font-medium">
              {L("boq_item")}
            </th>
            <th scope="col" className="pb-2 pl-3 text-right font-medium">
              Allocated
            </th>
            <th scope="col" className="pb-2 pl-3 text-right font-medium">
              Done
            </th>
            <th scope="col" className="pb-2 pl-3 text-right font-medium">
              Left
            </th>
            {boq.showAmount && (
              <th scope="col" className="pb-2 pl-3 text-right font-medium">
                Amount
              </th>
            )}
          </tr>
        </thead>
        <tbody>
          {boq.rows.map((r) => (
            <tr key={r.id} className="border-t border-line/70 align-top">
              <td className="py-2.5 pr-1">
                <p className="font-medium leading-snug text-ink">
                  <span className="tabular mr-1 text-muted">{r.code}</span>
                  {r.name}
                </p>
                <p className="mt-0.5 text-[0.6875rem] text-muted">{[r.unit, r.layer && L(r.layer), r.location].filter(Boolean).join(" · ")}</p>
                <div className="mt-1.5 flex items-center gap-2">
                  <span className="h-1 w-16 overflow-hidden rounded-full bg-brand-100">
                    <span className="block h-full rounded-full bg-brand-600" style={{ width: `${r.percent ?? 0}%` }} />
                  </span>
                  <span className="tabular text-[0.6875rem] text-muted">{formatPercent(r.percent, 0)}</span>
                </div>
              </td>
              <td className="tabular py-2.5 pl-3 text-right text-ink">{r.allocated}</td>
              <td className="tabular py-2.5 pl-3 text-right text-ink">{r.done}</td>
              <td
                className={cn(
                  "tabular py-2.5 pl-3 text-right",
                  r.overrun ? "font-medium text-warn" : r.left === "0" ? "text-slate-400" : "font-medium text-ink",
                )}
              >
                {r.overrun ? (
                  <span title={`Done ${r.overrun} more than allocated`}>
                    +{r.overrun}
                    <span className="block text-[0.625rem] font-normal">overrun</span>
                  </span>
                ) : (
                  r.left
                )}
              </td>
              {boq.showAmount && <td className="tabular whitespace-nowrap py-2.5 pl-3 text-right text-ink">{r.amount ?? "-"}</td>}
            </tr>
          ))}
        </tbody>
        {boq.totalAmount && (
          <tfoot>
            <tr className="border-t border-line">
              <td colSpan={4} className="pt-2.5 text-[0.8125rem] font-medium text-muted">
                Total
              </td>
              <td className="tabular whitespace-nowrap pl-3 pt-2.5 text-right font-semibold text-ink">{boq.totalAmount}</td>
            </tr>
          </tfoot>
        )}
      </table>
      {!boq.showAmount && (
        <p className="mt-3 flex items-center gap-1.5 text-xs text-muted">
          <EyeOff className="size-3.5" /> Amounts are hidden for your role.
        </p>
      )}
      <MoreLink to="/projects/$projectId/boq" projectId={projectId}>
        Open the {inSentence(L("boq"))}
      </MoreLink>
    </div>
  );
}

function ScheduleTab({ view, projectId }: { view: PanelView; projectId: string }) {
  const L = useLabels();
  const { schedule } = view;
  if (schedule.state !== "ready") return <SectionNote state={schedule.state} icon={CalendarClock} what={L("activity", "many")} />;
  return (
    <div>
      <ul className="space-y-2.5">
        {schedule.rows.map((r) => (
          <li key={r.id} className={cn("rounded-xl border px-4 py-3", r.critical ? "border-red-200/80" : "border-line")}>
            <div className="flex items-start justify-between gap-3">
              <p className="min-w-0 font-medium leading-snug text-ink">
                <span className="tabular mr-1 text-muted">{r.code}</span>
                {r.name}
              </p>
              <div className="flex shrink-0 items-center gap-1.5">
                {r.critical && <Badge tone="bad">{L("critical")}</Badge>}
                <Badge tone={STATUS_TONE[r.status]}>{L(r.status)}</Badge>
              </div>
            </div>
            <dl className="mt-2.5 grid grid-cols-3 gap-3 text-xs">
              <div>
                <dt className="text-muted">Dates</dt>
                <dd className="tabular mt-0.5 text-ink">
                  {r.start}
                  <br />
                  <span className="text-muted">to</span> {r.finish}
                </dd>
              </div>
              <div>
                <dt className="text-muted">Projected finish</dt>
                <dd className="tabular mt-0.5 text-ink">{r.projectedFinish}</dd>
              </div>
              <div>
                <dt className="text-muted">Delay</dt>
                <dd className={cn("tabular mt-0.5", r.delay ? TONE_TEXT[r.delay.tone] : "text-muted", r.delay?.tone === "warn" && "font-medium")}>
                  {r.delay?.text ?? "-"}
                </dd>
                {r.slack !== null && <dd className="tabular mt-0.5 text-muted">Slack {r.slack}</dd>}
              </div>
            </dl>
          </li>
        ))}
      </ul>
      <MoreLink to="/projects/$projectId/schedule" projectId={projectId}>
        Open the {inSentence(L("schedule"))}
      </MoreLink>
    </div>
  );
}

function PhotonTab({ view, projectId }: { view: PanelView; projectId: string }) {
  const L = useLabels();
  const { photon } = view;
  if (photon.state !== "ready") return <SectionNote state={photon.state} icon={ScanEye} what={`open ${inSentence(L("observation", "many"))}`} />;
  return (
    <div>
      <div className="flex items-center gap-3 rounded-xl bg-ai-soft/70 px-4 py-3">
        <div className="grid size-9 place-items-center rounded-full bg-white text-ai shadow-sm">
          <ScanEye className="size-4" />
        </div>
        <div>
          <p className="tabular text-[1.0625rem] font-semibold leading-tight text-ai">{photon.openCount} open</p>
          <p className="text-xs text-muted">{L("observation", "many")} waiting for review</p>
        </div>
      </div>
      {photon.rows.length > 0 && (
        <ul className="mt-3 divide-y divide-line/70">
          {photon.rows.map((r) => (
            <li key={r.id} className="py-3">
              <div className="flex items-baseline justify-between gap-3">
                <p className="min-w-0 truncate font-medium text-ink" title={r.work}>
                  {r.work}
                </p>
                <p className="tabular shrink-0 text-[1rem] font-semibold text-ai">{r.estimate}</p>
              </div>
              <p className="mt-0.5 text-xs text-muted">
                {r.when} · {r.confidence} confidence
              </p>
              {r.note && <p className="mt-1.5 rounded-lg bg-slate-50 px-2.5 py-1.5 text-xs text-slate-600">{r.note}</p>}
            </li>
          ))}
        </ul>
      )}
      <MoreLink to="/projects/$projectId/observations" projectId={projectId}>
        Review {inSentence(L("observation", "many"))}
      </MoreLink>
    </div>
  );
}

function TasksTab({ view, projectId, onComment }: { view: PanelView; projectId: string; /** Absent when the role may not comment. */ onComment?: () => void }) {
  const L = useLabels();
  const { tasks } = view;
  return (
    <div className="space-y-5">
      <div className="grid grid-cols-2 gap-2.5">
        <Link
          to="/tasks"
          title={`The ${inSentence(L("project"))}'s ${inSentence(L("task", "many"))}`}
          search={tasks.mineOnly ? { project: projectId } : { scope: "all", project: projectId }}
          className="group rounded-xl border border-line px-4 py-3 transition-colors hover:border-brand-200 hover:bg-brand-50/50"
        >
          <p className="flex items-center justify-between text-xs text-muted">
            {tasks.mineOnly ? `My open ${inSentence(L("task", "many"))}` : `Open ${inSentence(L("task", "many"))}`}{" "}
            <ArrowUpRight className="size-3.5 text-slate-300 transition-colors group-hover:text-brand-600" />
          </p>
          <p className="tabular mt-0.5 text-[1.375rem] font-semibold text-ink">{tasks.openTasks}</p>
        </Link>
        <button
          type="button"
          onClick={onComment}
          disabled={!onComment}
          className="group rounded-xl border border-line px-4 py-3 text-left transition-colors enabled:hover:border-brand-200 enabled:hover:bg-brand-50/50"
        >
          <p className="flex items-center justify-between text-xs text-muted">
            {L("comment", "many")} <ArrowUpRight className="size-3.5 text-slate-300 transition-colors group-hover:text-brand-600" />
          </p>
          {tasks.comments === null ? (
            <p className="mt-1.5 text-xs text-muted">Count not available for your role</p>
          ) : (
            <p className="tabular mt-0.5 text-[1.375rem] font-semibold text-ink">{tasks.comments}</p>
          )}
        </button>
      </div>
      <section aria-label={L("recovery_action", "many")}>
        <h3 className="mb-2 text-[0.8125rem] font-semibold text-ink">{L("recovery_action", "many")}</h3>
        {tasks.actionsState !== "ready" ? (
          <p className="rounded-xl border border-dashed border-line px-4 py-4 text-center text-xs text-muted">
            {tasks.actionsState === "hidden" ? "Not available for your role." : `No open ${inSentence(L("recovery_action", "many"))} here.`}
          </p>
        ) : (
          <ul className="space-y-2">
            {tasks.actions.map((a) => (
              <li key={a.id} className="rounded-xl border border-line px-4 py-3">
                <p className="font-medium leading-snug text-ink">{a.title}</p>
                <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted">
                  <span>{a.work}</span>
                  {a.due && <span className={cn(a.overdue && "font-medium text-bad")}>· Due {a.due}</span>}
                  {a.overdue && <Badge tone="bad">Overdue</Badge>}
                </p>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

/** A section with nothing to show, or not shown to this role: a quiet note in place of the rows. */
function SectionNote({ state, icon: Icon, what }: { state: SectionState; icon: LucideIcon; what: string }) {
  const hidden = state === "hidden";
  return (
    <div className="flex flex-col items-center rounded-xl border border-dashed border-brand-200 px-6 py-9 text-center">
      <div className="mb-3 grid size-11 place-items-center rounded-full bg-brand-50 text-brand-600">
        {hidden ? <EyeOff className="size-5" /> : <Icon className="size-5" />}
      </div>
      <p className="text-[0.9375rem] font-semibold text-ink">{hidden ? "Not available for your role" : `No ${inSentence(what)} here`}</p>
      <p className="mt-1 max-w-[18rem] text-xs text-muted">
        {hidden ? `Your role does not show ${inSentence(what)}. Ask an admin if you need them.` : `Nothing in this part of the model yet.`}
      </p>
    </div>
  );
}

function Facts({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section aria-label={title}>
      <h3 className="mb-2 text-[0.8125rem] font-semibold text-ink">{title}</h3>
      <dl className="grid grid-cols-2 gap-x-6 gap-y-3 rounded-xl border border-line px-4 py-3.5 text-[0.8125rem]">{children}</dl>
    </section>
  );
}

function Fact({ label, value, wide }: { label: string; value: ReactNode; wide?: boolean }) {
  return (
    <div className={wide ? "col-span-2" : undefined}>
      <dt className="text-xs text-muted">{label}</dt>
      <dd className="tabular mt-0.5 break-words text-ink">{value}</dd>
    </div>
  );
}

function MoreLink({
  to,
  projectId,
  children,
}: {
  to: "/projects/$projectId/boq" | "/projects/$projectId/schedule" | "/projects/$projectId/observations";
  projectId: string;
  children: ReactNode;
}) {
  return (
    <Link to={to} params={{ projectId }} className="mt-4 inline-flex items-center gap-1 text-[0.8125rem] font-medium text-brand-700 hover:underline">
      {children} <ChevronRight className="size-3.5" />
    </Link>
  );
}

function PanelSkeleton() {
  const bar = "animate-pulse rounded-md bg-slate-100";
  return (
    <div className="flex-1 px-5 pt-4" aria-busy="true" aria-label="Loading">
      <div className={cn(bar, "h-3 w-32")} />
      <div className={cn(bar, "mt-2.5 h-5 w-48")} />
      <div className="mt-5 grid grid-cols-2 gap-2.5">
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className="h-[5.25rem] animate-pulse rounded-xl bg-slate-50" />
        ))}
      </div>
      <div className={cn(bar, "mt-5 h-2 w-full rounded-full")} />
      <div className="mt-7 flex gap-4">
        {[0, 1, 2, 3, 4].map((i) => (
          <div key={i} className={cn(bar, "h-3 w-12")} />
        ))}
      </div>
      <div className="mt-6 space-y-3">
        {[0, 1, 2].map((i) => (
          <div key={i} className="h-14 animate-pulse rounded-xl bg-slate-50" />
        ))}
      </div>
    </div>
  );
}

/** The app's task creation, for this project (needs the project list the task modal picks from). */
function TaskModal({ projectId, locationId, onClose }: { projectId: string; locationId: string; onClose: () => void }) {
  const L = useLabels();
  const qc = useQueryClient();
  const projects = useQuery({ queryKey: ["projects"], queryFn: () => api.get<ProjectSummary[]>("/projects") });
  if (!projects.data) {
    return (
      <Modal open onClose={onClose} title={`New ${inSentence(L("task"))}`}>
        {projects.error ? <ErrorNote error={projects.error} /> : <PageLoading />}
      </Modal>
    );
  }
  return (
    <NewTaskModal
      projects={projects.data}
      defaultProjectId={projectId}
      entityType="location"
      entityId={locationId}
      onClose={onClose}
      onCreated={() => {
        // The task counts on the location's summary.
        void qc.invalidateQueries({ queryKey: spaceKeys.nodes(projectId) });
        onClose();
      }}
    />
  );
}

/** The design files linked to this location or to anything below it (plan slice 4): the latest version of each. */
function DrawingsTab({ projectId, files, loading, error }: { projectId: string; files: DesignNodeFile[] | undefined; loading: boolean; error: unknown }) {
  const L = useLabels();
  if (loading) return <p className="py-6 text-center text-xs text-muted">Loading</p>;
  if (error) return <p className="rounded-xl border border-dashed border-line px-4 py-4 text-center text-xs text-muted">{error instanceof Error ? error.message : "Could not load"}</p>;
  if (!files?.length)
    return <p className="rounded-xl border border-dashed border-line px-4 py-4 text-center text-xs text-muted">No {inSentence(L("drawing", "many"))} are linked here. Link a file from its page in {L("design")}.</p>;
  return (
    <ul aria-label={L("drawing", "many")} className="space-y-2">
      {files.map((f) => (
        <li key={f.id}>
          <Link
            to="/projects/$projectId/design/$fileId"
            params={{ projectId, fileId: f.id }}
            className="flex items-center gap-3 rounded-xl border border-line px-3 py-2.5 transition-colors hover:border-brand-200 hover:bg-brand-50/50"
          >
            {f.hasThumbnail ? (
              <img src={designDerivedUrl(projectId, f.id, f.latestVersionId, "thumbnail")} alt="" loading="lazy" className="size-12 shrink-0 rounded border border-line bg-white object-contain" />
            ) : (
              <span className="size-12 shrink-0 rounded border border-dashed border-line" aria-hidden />
            )}
            <span className="min-w-0 flex-1">
              <span className="block truncate font-medium text-ink">{f.name}</span>
              <span className="block truncate text-xs text-muted">
                {f.code}, {f.linkedTo.map((n) => n.name).join(", ")}
              </span>
            </span>
            <DesignStatusBadge status={f.status} />
          </Link>
        </li>
      ))}
    </ul>
  );
}
