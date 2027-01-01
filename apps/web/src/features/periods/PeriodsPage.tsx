import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { formatChainage, varianceReasonLabel, type VarianceReasonDef, typedNumber } from "@pmis/shared";
import { CalendarCheck, CalendarPlus, Check, FileDown, FileText, ListChecks, Lock, RotateCcw, Save } from "lucide-react";
import { useState } from "react";
import { Dropdown } from "@/components/dropdown";
import { Page } from "@/components/Page";
import { Modal, useToast } from "@/components/overlay";
import { Badge, Button, Card, CardBody, CardHeader, EmptyState, ErrorNote, Field, Input, PageLoading, Segmented, Select, StatTile } from "@/components/ui";
import { useAccess, useMe } from "@/features/auth/session";
import { DataGapBanner } from "@/features/gaps";
import { useProject, useProjectId } from "@/features/project/useProject";
import { api, downloadFile } from "@/lib/api";
import { cn } from "@/lib/cn";
import { formatDate, formatMoneyShort, formatPercent, formatQty } from "@/lib/format";
import { inSentence, useLabels, useRoleLabel } from "@/lib/labels";
import { describePeriodRule } from "@/lib/period-rule";
import type { Member, PeriodItem, PeriodList, PeriodReview, PeriodReviewRow, PeriodRowStatus, TaskRef } from "@/lib/types";

/** "November 2026" for a calendar month, else its dates: "26 Oct to 25 Nov 2026", "7 Dec to 13 Dec 2026". */
export function periodLabel(p: { kind: string; start: string; end: string }): string {
  const d = (iso: string, o: Intl.DateTimeFormatOptions) => new Date(`${iso}T00:00:00`).toLocaleDateString("en-IN", o);
  if (isCalendarMonth(p)) return d(p.start, { month: "long", year: "numeric" });
  return `${d(p.start, { day: "numeric", month: "short" })} to ${d(p.end, { day: "numeric", month: "short", year: "numeric" })}`;
}

/** A monthly period that is exactly one calendar month, named by its month. */
const isCalendarMonth = (p: { kind: string; start: string; end: string }) =>
  p.kind === "month" && p.start.endsWith("-01") && addDays(p.end, 1).endsWith("-01") && p.start.slice(0, 7) === p.end.slice(0, 7);
const addDays = (iso: string, n: number) => new Date(Date.parse(`${iso}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const share = (part: number, whole: number) => (whole > 0 ? (part / whole) * 100 : null);

/** Query keys that change when a period opens, closes or is reviewed. */
const AFFECTED = ["periods", "period", "portfolio", "tasks"];

/**
 * Period review (domain model 12.6): plan from the baseline, work carried over from before the period, target set by
 * the project manager, achieved from progress entries. Items behind target get a reason and a recovery action (a
 * task), while the period runs or after it closes; closing freezes a snapshot.
 */
export function PeriodsPage() {
  const projectId = useProjectId();
  const project = useProject();
  const { can } = useAccess();
  const L = useLabels();
  const qc = useQueryClient();
  const toast = useToast();
  // Opening a period is create on periods; targets, reasons and closing are edit (as the API checks).
  const canOpen = can("periods", "create");
  const canManage = can("periods", "edit");
  const list = useQuery({ queryKey: ["periods", projectId], queryFn: () => api.get<PeriodList>(`/projects/${projectId}/periods`) });
  const [chosen, setChosen] = useState<string | null>(null);
  const periodId = chosen ?? list.data?.periods[0]?.id ?? null;
  const review = useQuery({
    queryKey: ["period", projectId, periodId],
    queryFn: () => api.get<PeriodReview>(`/projects/${projectId}/periods/${periodId}`),
    enabled: !!periodId,
  });
  const [confirmClose, setConfirmClose] = useState(false);
  const [firstStart, setFirstStart] = useState<string | null>(null);

  const refresh = () => Promise.all(AFFECTED.map((k) => qc.invalidateQueries({ queryKey: [k] })));
  const open = useMutation({
    mutationFn: (startDate?: string) => api.post<PeriodItem>(`/projects/${projectId}/periods`, startDate ? { startDate } : {}),
    onSuccess: async (p) => {
      toast("ok", `${periodLabel(p)} opened with targets proposed from the plan`);
      setChosen(p.id);
      setFirstStart(null);
      await refresh();
    },
    onError: (e) => toast("error", e.message),
  });
  const close = useMutation({
    mutationFn: (id: string) => api.post(`/projects/${projectId}/periods/${id}/close`),
    onSuccess: async () => {
      toast("ok", `${L("period")} closed. Its figures are frozen.`);
      setConfirmClose(false);
      await refresh();
    },
    onError: (e) => toast("error", e.message),
  });

  if (project.isLoading || list.isLoading) return <PageLoading />;
  if (project.error || list.error) return <ErrorNote error={project.error ?? list.error} />;
  const data = list.data!;
  const current = data.periods.find((p) => p.id === periodId) ?? null;
  const closable = current?.status === "open" && current.end < data.today;
  // An open period closes only after its last day, so the snapshot holds all of its work; say when.
  const closesLater = current?.status === "open" && !closable;
  const closeHint = current && closesLater ? `You can close ${isCalendarMonth(current) ? periodLabel(current) : `this ${inSentence(L("period"))}`} after ${formatDate(current.end)}` : null;
  const nextLabel = periodLabel({ kind: data.kind, ...data.next });

  return (
    <Page
      title={L("period_review")}
      subtitle={`Plan from the ${inSentence(L("baseline"))}, ${inSentence(L("target"))} set by the ${inSentence(L("project_manager"))}, achieved from ${inSentence(L("progress_entry", "many"))}. Weighted by value.`}
      actions={
        <>
          {data.periods.length > 0 && (
            <Dropdown
              ariaLabel={L("period")}
              className="w-60"
              value={periodId}
              onChange={setChosen}
              options={data.periods.map((p) => ({ value: p.id, label: periodLabel(p), hint: p.status === "open" ? "Open" : "Closed" }))}
            />
          )}
          {canManage && closable && (
            <Button variant="primary" onClick={() => setConfirmClose(true)}>
              <Lock className="size-4" /> Close {periodLabel(current)}
            </Button>
          )}
          {canManage && current && closeHint && (
            // The hint hangs below the button, so the button lines up with the other header actions.
            <div className="relative" title={closeHint}>
              <Button disabled aria-describedby="close-period-hint">
                <Lock className="size-4" /> Close {periodLabel(current)}
              </Button>
              <p id="close-period-hint" className="absolute right-0 top-full mt-1 whitespace-nowrap text-xs text-muted">
                {closeHint}
              </p>
            </div>
          )}
          {canOpen && data.periods.length > 0 && data.next.canOpen && (
            <Button variant={closable ? "secondary" : "primary"} loading={open.isPending} onClick={() => open.mutate(undefined)}>
              <CalendarPlus className="size-4" /> Open {nextLabel}
            </Button>
          )}
        </>
      }
    >
      <DataGapBanner area="periods" />
      {data.periods.length === 0 ? (
        <Card>
          <CardBody className="pt-7">
            <EmptyState
              icon={CalendarCheck}
              title={`No ${inSentence(L("period", "many"))} yet`}
              body={`${describePeriodRule(data.rule)}, as set in ${L("project_settings")}. Opening one proposes a ${inSentence(L("target"))} per ${inSentence(L("allocation"))} from the baseline plan.`}
              action={
                canOpen && (
                  <div className="flex flex-wrap items-end justify-center gap-3">
                    <Field label={`Start from the ${inSentence(L("period"))} containing`}>
                      <Input type="date" className="w-48" max={data.today} value={firstStart ?? data.today} onChange={(e) => setFirstStart(e.target.value)} />
                    </Field>
                    <Button variant="primary" loading={open.isPending} onClick={() => open.mutate(firstStart ?? data.today)}>
                      <CalendarPlus className="size-4" /> Open first {inSentence(L("period"))}
                    </Button>
                  </div>
                )
              }
            />
          </CardBody>
        </Card>
      ) : review.isLoading || !review.data ? (
        review.error ? <ErrorNote error={review.error} /> : <PageLoading />
      ) : (
        <ReviewBody key={review.data.period.id} projectId={projectId} review={review.data} canManage={canManage} today={data.today} onChanged={refresh} />
      )}

      {confirmClose && current && (
        <Modal
          open
          onClose={() => setConfirmClose(false)}
          title={`Close ${periodLabel(current)}`}
          footer={
            <>
              <Button onClick={() => setConfirmClose(false)}>Cancel</Button>
              <Button variant="primary" loading={close.isPending} onClick={() => close.mutate(current.id)}>
                Close and freeze
              </Button>
            </>
          }
        >
          <p className="text-[0.9375rem]">
            Plan, {inSentence(L("target"))}, achieved, measured and {inSentence(L("ai_estimate"))} are frozen per {inSentence(L("allocation"))}, with dates and progress per{" "}
            {inSentence(L("activity"))}. They never change afterwards, even if late updates are dated inside this period.
          </p>
          <p className="mt-3 text-sm text-muted">
            Reasons and {inSentence(L("recovery_action", "many"))} already recorded are kept. After closing, record one for each item still behind {inSentence(L("target"))}, and download the{" "}
            {inSentence(L("period"))} report for your team or the {inSentence(L("customer"))}.
          </p>
        </Modal>
      )}
    </Page>
  );
}

function ReviewBody({ projectId, review, canManage, today, onChanged }: { projectId: string; review: PeriodReview; canManage: boolean; today: string; onChanged: () => Promise<unknown> }) {
  const L = useLabels();
  const toast = useToast();
  const { sees } = useAccess();
  const seesMoney = sees("contract_money");
  const { period, rows } = review;
  const isOpen = period.status === "open";
  const [filter, setFilter] = useState<"all" | "behind">(isOpen ? "all" : "behind");
  const [edits, setEdits] = useState<Record<string, string>>({});
  const [reviewing, setReviewing] = useState<PeriodReviewRow | null>(null);

  const s = period.summary;
  const behind = rows.filter((r) => r.behind);
  const toReview = behind.filter((r) => !r.reason).length;
  const shown = filter === "behind" ? behind : rows;
  const dirty = Object.entries(edits).filter(([id, v]) => {
    const row = rows.find((r) => r.allocationId === id);
    return row && v.trim() !== "" && typedNumber(v) !== shownTarget(row.target);
  });

  const save = useMutation({
    mutationFn: () => {
      const targets = dirty.map(([allocationId, v]) => ({ allocationId, targetQuantity: typedNumber(v) }));
      if (targets.some((t) => Number.isNaN(t.targetQuantity))) throw new Error("Enter each target as a number, such as 1500 or 1,500.50");
      return api.put(`/projects/${projectId}/periods/${period.id}/targets`, { targets });
    },
    onSuccess: async () => {
      toast("ok", `${dirty.length} ${dirty.length === 1 ? inSentence(L("target")) : inSentence(L("target", "many"))} saved`);
      setEdits({});
      await onChanged();
    },
    onError: (e) => toast("error", e.message),
  });

  const ofTarget = share(s.achievedValue, s.targetValue);
  // Work carried over is part of the proposed target, so the target can be well above the plan for the period.
  const carriedValue = rows.reduce((sum, r) => sum + r.carriedOver * (r.rate ?? 0), 0);
  const carriedCount = rows.filter((r) => r.carriedOver > 0).length;
  // Without contract money (ADR 0019) the tiles count items instead of adding up their value.
  const items = (n: number) => `${n} ${n === 1 ? inSentence(L("boq_item")) : inSentence(L("boq_item", "many"))}`;
  const planned = rows.filter((r) => r.plan > 0).length;
  const targeted = rows.filter((r) => r.target > 0).length;
  const worked = rows.filter((r) => r.achieved !== 0).length;
  return (
    <>
      <div className="grid grid-cols-2 gap-5 xl:grid-cols-4">
        {seesMoney ? (
          <>
            <StatTile tone="lavender" label="Plan" value={formatMoneyShort(s.planValue)} sub={`${formatDate(period.start)} to ${formatDate(period.end)}`} />
            <StatTile
              tone="blue"
              label={L("target")}
              value={formatMoneyShort(s.targetValue)}
              sub={
                carriedValue > 0 ? `Includes ${formatMoneyShort(carriedValue)} carried over` : s.planValue > 0 ? `${formatPercent(share(s.targetValue, s.planValue), 0)} of plan` : "Nothing planned"
              }
            />
            <StatTile
              tone="mint"
              label="Achieved"
              value={formatMoneyShort(s.achievedValue)}
              valueTone={ofTarget === null ? undefined : ofTarget >= 100 - review.thresholdPct ? "ok" : "bad"}
              sub={ofTarget === null ? (isOpen ? "So far" : "No target set") : `${formatPercent(ofTarget, 0)} of ${inSentence(L("target"))}${isOpen ? " so far" : ""}`}
            />
          </>
        ) : (
          <>
            <StatTile tone="lavender" label="Plan" value={items(planned)} sub={`${formatDate(period.start)} to ${formatDate(period.end)}`} />
            <StatTile
              tone="blue"
              label={L("target")}
              value={items(targeted)}
              sub={carriedCount > 0 ? `${carriedCount} with work carried over` : `With a ${inSentence(L("target"))} in this ${inSentence(L("period"))}`}
            />
            <StatTile tone="mint" label="Achieved" value={items(worked)} sub={isOpen ? "With work recorded so far" : "With work recorded"} />
          </>
        )}
        <StatTile
          tone="peach"
          label={`Behind ${inSentence(L("target"))}`}
          value={s.behind}
          valueTone={s.behind ? "warn" : "ok"}
          sub={!s.behind ? `None short by more than ${review.thresholdPct}%` : toReview ? `${toReview} without a reason yet` : "All reviewed"}
        />
      </div>

      {!isOpen && <ReportDownloads projectId={projectId} periodId={period.id} internal={seesMoney} />}

      {review.carriedActions.length > 0 && <CarriedActions actions={review.carriedActions} today={today} onChanged={onChanged} />}

      <Card>
        <CardHeader
          title={isOpen ? `Plan, ${inSentence(L("target"))} and achieved` : "Variance review"}
          subtitle={
            isOpen
              ? `Achieved updates daily from ${inSentence(L("progress_entry", "many"))} and accepted ${inSentence(L("observation", "many"))}. Carried over is work planned before this ${inSentence(L("period"))} and not done.${canManage ? ` Adjust a ${inSentence(L("target"))} to what is realistic, and record a reason as soon as an item falls behind.` : ""}`
              : `Frozen at close${period.closedAt ? ` on ${formatDate(period.closedAt)}` : ""}. Items short of ${inSentence(L("target"))} by more than ${review.thresholdPct}% need a reason and a ${inSentence(L("recovery_action"))}.`
          }
          actions={
            <>
              {isOpen && canManage && dirty.length > 0 && (
                <>
                  <Button size="sm" variant="ghost" onClick={() => setEdits({})}>
                    <RotateCcw className="size-4" /> Undo
                  </Button>
                  <Button size="sm" variant="primary" loading={save.isPending} onClick={() => save.mutate()}>
                    <Save className="size-4" /> Save {dirty.length} {dirty.length === 1 ? inSentence(L("target")) : inSentence(L("target", "many"))}
                  </Button>
                </>
              )}
              <Segmented
                value={filter}
                onChange={setFilter}
                options={[
                  { value: "all", label: `All (${rows.length})` },
                  { value: "behind", label: `Behind (${behind.length})` },
                ]}
              />
            </>
          }
        />
        <CardBody className="px-0 pb-2 pt-2">
          {shown.length === 0 ? (
            <div className="px-7 pb-5">
              <EmptyState icon={ListChecks} title={filter === "behind" ? `Nothing behind ${inSentence(L("target"))}` : "Nothing planned or done in this period"} />
            </div>
          ) : (
            <ReviewTable rows={shown} reasons={review.reasons} today={today} isOpen={isOpen} canManage={canManage} edits={edits} setEdits={setEdits} onReview={setReviewing} />
          )}
        </CardBody>
      </Card>

      {reviewing && (
        <VarianceModal projectId={projectId} periodId={period.id} isOpen={isOpen} row={reviewing} reasons={review.reasons} today={today} onClose={() => setReviewing(null)} onDone={onChanged} />
      )}
    </>
  );
}

/** A target as the input shows it: to two places, like the plan. */
const shownTarget = (t: number) => Math.round(t * 100) / 100;

function ReviewTable({
  rows,
  reasons,
  today,
  isOpen,
  canManage,
  edits,
  setEdits,
  onReview,
}: {
  rows: PeriodReviewRow[];
  reasons: VarianceReasonDef[];
  today: string;
  isOpen: boolean;
  canManage: boolean;
  edits: Record<string, string>;
  setEdits: (f: (e: Record<string, string>) => Record<string, string>) => void;
  onReview: (r: PeriodReviewRow) => void;
}) {
  const L = useLabels();
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead>
          <tr className="border-b border-line text-left text-[0.8125rem] text-muted">
            <th className="py-2.5 pl-7 pr-2.5 font-semibold">
              {L("location")} and {inSentence(L("boq_item"))}
            </th>
            <th className="px-2.5 py-2.5 text-right font-semibold">Plan</th>
            <th
              className="whitespace-nowrap px-2.5 py-2.5 text-right font-semibold"
              title={`Planned before this ${inSentence(L("period"))} and not done by its start. The proposed ${inSentence(L("target"))} includes it.`}
            >
              Carried over
            </th>
            <th className="px-2.5 py-2.5 text-right font-semibold">{L("target")}</th>
            <th className="px-2.5 py-2.5 text-right font-semibold">Achieved</th>
            <th className="px-2.5 py-2.5 text-right font-semibold">Variance</th>
            <th className="px-2.5 py-2.5 text-right font-semibold" title={`Approved ${inSentence(L("measurement_book"))} quantity by period end`}>
              Measured
            </th>
            <th className="px-2.5 py-2.5 text-right font-semibold">{L("ai_estimate")}</th>
            <th className="py-2.5 pl-4 pr-7 font-semibold">Status and review</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => {
            const where = [
              r.locationTrail || null,
              r.layer ? L(r.layer) : null,
              r.fromChainage !== null && r.toChainage !== null ? `${formatChainage(r.fromChainage)} to ${formatChainage(r.toChainage)}` : null,
            ].filter((w) => w && w !== r.locationName);
            const left = r.allocated - (r.cumulative - r.achieved);
            const zero = (n: number) => Math.abs(n) < 0.005;
            return (
              <tr key={r.allocationId} aria-label={`${r.itemCode} at ${r.locationName}`} className={cn("border-b border-line align-top last:border-b-0", r.behind && "bg-red-50/40")}>
                <td className="w-64 max-w-64 py-2.5 pl-7 pr-2.5">
                  <p className="truncate" title={[r.locationName, ...where].join(" · ")}>
                    <span className="font-medium">{r.locationName}</span>
                    {where.length > 0 && <span className="text-xs text-muted"> · {where.join(" · ")}</span>}
                  </p>
                  <p className="truncate" title={`${r.itemCode} ${r.itemName}`}>
                    <span className="font-medium">{r.itemCode}</span> {r.itemName}
                  </p>
                  <p className="truncate text-xs text-muted">
                    {formatQty(r.cumulative)} of {formatQty(r.allocated)} {r.unit ?? ""} done by period end
                  </p>
                </td>
                <td className={cn("tabular px-2.5 py-2.5 text-right", zero(r.plan) && "text-muted")}>{formatQty(r.plan)}</td>
                <td className={cn("tabular px-2.5 py-2.5 text-right", zero(r.carriedOver) ? "text-muted" : "font-medium text-warn")}>{formatQty(r.carriedOver)}</td>
                <td className="tabular px-2.5 py-2.5 text-right">
                  {isOpen && canManage ? (
                    <Input
                      aria-label={`Target for ${r.itemCode} at ${r.locationName}`}
                      inputMode="decimal"
                      // A text box does not enforce this; the API refuses more than what is left. It tells the most that fits.
                      max={left}
                      className="-my-1 ml-auto h-8 w-24 px-2.5 text-right"
                      // Shown to two places like the plan; the stored target changes only when someone edits it.
                      value={edits[r.allocationId] ?? String(shownTarget(r.target))}
                      onChange={(e) => setEdits((x) => ({ ...x, [r.allocationId]: e.target.value }))}
                    />
                  ) : (
                    formatQty(r.target)
                  )}
                </td>
                <td className="tabular px-2.5 py-2.5 text-right font-medium">{formatQty(r.achieved)}</td>
                <td className={cn("tabular whitespace-nowrap px-2.5 py-2.5 text-right", r.behind ? "text-bad" : r.variance > 0.005 ? "text-ok" : "text-muted")}>
                  {zero(r.variance) ? "0" : `${r.variance > 0 ? "+" : ""}${formatQty(r.variance)}`}
                </td>
                <td className={cn("tabular px-2.5 py-2.5 text-right", r.measured === null && "text-muted")}>{r.measured === null ? "-" : formatQty(r.measured)}</td>
                <td className={cn("tabular px-2.5 py-2.5 text-right", r.aiPercent === null ? "text-muted" : "text-ai")}>{formatPercent(r.aiPercent)}</td>
                <td className="min-w-48 py-2.5 pl-4 pr-7">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <StatusBadge status={r.status} />
                    {r.reason ? (
                      <>
                        <Badge tone="brand">{varianceReasonLabel({ varianceReasons: reasons }, r.reason)}</Badge>
                        {r.task && <TaskStatus task={r.task} today={today} />}
                        {canManage && (
                          <button className="text-[0.8125rem] font-medium text-brand-600 hover:underline" onClick={() => onReview(r)}>
                            Edit
                          </button>
                        )}
                      </>
                    ) : r.behind && canManage ? (
                      <Button size="sm" onClick={() => onReview(r)}>
                        Record reason
                      </Button>
                    ) : r.behind && !isOpen ? (
                      <span className="text-[0.8125rem] text-muted">Needs a reason</span>
                    ) : null}
                  </div>
                  {r.reason && (
                    <div>
                      <p className="mt-1 text-[0.8125rem]">{r.recoveryAction}</p>
                      {r.task && (
                        <p className="text-xs text-muted">
                          {r.task.assigneeName ?? "-"} · due {formatDate(r.task.dueDate)}
                        </p>
                      )}
                    </div>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

/** Where an item stands against its target; work done with a target of zero is unplanned. */
function StatusBadge({ status }: { status: PeriodRowStatus }) {
  const L = useLabels();
  if (status === "behind") return <Badge tone="warn">Behind</Badge>;
  if (status === "on_target") return <Badge tone="ok">On {inSentence(L("target"))}</Badge>;
  if (status === "ahead") return <Badge tone="ok">Ahead</Badge>;
  if (status === "unplanned")
    return (
      <span title={`Done in this ${inSentence(L("period"))} with nothing planned, carried over or targeted`}>
        <Badge tone="brand">Unplanned</Badge>
      </span>
    );
  return <span className="text-muted">-</span>;
}

function TaskStatus({ task, today }: { task: TaskRef; today: string }) {
  if (task.status === "done") return <Badge tone="ok">Done</Badge>;
  if (task.dueDate && task.dueDate < today) return <Badge tone="bad">Overdue</Badge>;
  return <Badge tone="neutral">Open</Badge>;
}

/** Recovery actions from the previous review, checked in this one. */
function CarriedActions({ actions, today, onChanged }: { actions: TaskRef[]; today: string; onChanged: () => Promise<unknown> }) {
  const L = useLabels();
  const toast = useToast();
  const { can } = useAccess();
  const { data: me } = useMe();
  // A recovery action is a task: its owner marks it done, anyone else needs edit on tasks (as the tasks API checks).
  const mayMark = (a: TaskRef) => can("tasks", "edit") || (!!a.assigneeId && a.assigneeId === me?.identity?.id);
  const done = actions.filter((a) => a.status === "done").length;
  const mark = useMutation({
    mutationFn: (a: { id: string; status: "open" | "done" }) => api.patch(`/tasks/${a.id}`, { status: a.status }),
    onSuccess: async (_r, a) => {
      toast("ok", a.status === "done" ? "Marked done" : "Reopened");
      await onChanged();
    },
    onError: (e) => toast("error", e.message),
  });
  return (
    <Card>
      <CardHeader title={`${L("recovery_action", "many")} from the last review`} subtitle={`${done} of ${actions.length} done. Check each one before setting this period's ${inSentence(L("target", "many"))}.`} />
      <CardBody className="pt-1">
        <ul className="divide-y divide-line">
          {actions.map((a) => (
            <li key={a.id} className="flex flex-wrap items-center justify-between gap-3 py-3" aria-label={a.title}>
              <div className="min-w-0">
                <p className={cn("font-medium", a.status === "done" && "text-muted line-through")}>{a.title}</p>
                <p className="text-[0.8125rem] text-muted">
                  {a.assigneeName ?? "-"} · due {formatDate(a.dueDate)}
                </p>
              </div>
              <div className="flex items-center gap-3">
                <TaskStatus task={a} today={today} />
                {mayMark(a) &&
                  (a.status === "done" ? (
                    <Button size="sm" variant="ghost" onClick={() => mark.mutate({ id: a.id, status: "open" })}>
                      Reopen
                    </Button>
                  ) : (
                    <Button size="sm" onClick={() => mark.mutate({ id: a.id, status: "done" })}>
                      <Check className="size-4" /> Mark done
                    </Button>
                  ))}
              </div>
            </li>
          ))}
        </ul>
      </CardBody>
    </Card>
  );
}

function VarianceModal({
  projectId,
  periodId,
  isOpen,
  row,
  reasons,
  today,
  onClose,
  onDone,
}: {
  projectId: string;
  periodId: string;
  isOpen: boolean;
  row: PeriodReviewRow;
  reasons: VarianceReasonDef[];
  today: string;
  onClose: () => void;
  onDone: () => Promise<unknown>;
}) {
  const L = useLabels();
  const toast = useToast();
  const members = useQuery({ queryKey: ["members", projectId], queryFn: () => api.get<Member[]>(`/projects/${projectId}/members`) });
  const [reason, setReason] = useState(row.reason ?? "");
  // Reasons in use, and a retired one already on this row so editing the action keeps it.
  const choices = reasons.filter((r) => r.active || r.key === row.reason);
  const [action, setAction] = useState(row.recoveryAction ?? "");
  const [owner, setOwner] = useState<string>("");
  const [due, setDue] = useState(row.task?.dueDate ?? addDays(today, 7));
  const { data: me } = useMe();
  const roleLabel = useRoleLabel();
  // Default owner: the current owner, else a site engineer, else the person reviewing, else the first member.
  const list = members.data ?? [];
  const ownerId =
    owner ||
    (list.find((m) => m.name === row.task?.assigneeName) ?? list.find((m) => m.role === "site_engineer") ?? list.find((m) => m.id === me?.identity?.id) ?? list[0])?.id ||
    "";
  const valid = reason !== "" && action.trim().length >= 3 && !!ownerId && !!due;
  const save = useMutation({
    mutationFn: () => api.put(`/projects/${projectId}/periods/${periodId}/variances/${row.allocationId}`, { reason, recoveryAction: action.trim(), ownerId, dueDate: due }),
    onSuccess: async () => {
      toast("ok", `${L("recovery_action")} saved as a ${inSentence(L("task"))}`);
      onClose();
      await onDone();
    },
    onError: (e) => toast("error", e.message),
  });
  const short = row.target - row.achieved;
  return (
    <Modal
      open
      onClose={onClose}
      title="Variance review"
      subtitle={`${row.itemCode} ${row.itemName} at ${[row.locationTrail, row.locationName].filter(Boolean).join(" › ")}`}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" loading={save.isPending} disabled={!valid} onClick={() => save.mutate()}>
            Save
          </Button>
        </>
      }
    >
      <p className="mb-5 text-[0.9375rem]">
        Achieved <b className="tabular">{formatQty(row.achieved)}</b> of a {inSentence(L("target"))} of <b className="tabular">{formatQty(row.target)}</b> {row.unit ?? ""}
        {row.carriedOver > 0.005 && (
          <>
            {" "}
            (including <b className="tabular">{formatQty(row.carriedOver)}</b> carried over from before this {inSentence(L("period"))})
          </>
        )}
        {isOpen ? " so far" : ""}: {short < 0 ? "ahead by" : "short by"} <b className={cn("tabular", short > 0 && "text-bad")}>{formatQty(Math.abs(short))}</b>.
      </p>
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          if (valid) save.mutate();
        }}
      >
        <Field label="Reason">
          <Select value={reason} onChange={(e) => setReason(e.target.value)} autoFocus>
            <option value="" disabled>
              Choose a reason
            </option>
            {choices.map((r) => (
              <option key={r.key} value={r.key}>
                {r.label}
              </option>
            ))}
          </Select>
        </Field>
        <Field label={L("recovery_action")} hint={`Becomes a ${inSentence(L("task"))} for the owner, checked at the next review.`}>
          <Input value={action} onChange={(e) => setAction(e.target.value)} maxLength={500} placeholder="For example: add a second shuttering gang" />
        </Field>
        <div className="grid grid-cols-2 gap-4">
          <Field label="Owner">
            <Select value={ownerId} onChange={(e) => setOwner(e.target.value)} disabled={members.isLoading}>
              {list.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name} ({roleLabel(m.role, m.roleName)})
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Due date">
            <Input type="date" value={due} min={today} onChange={(e) => setDue(e.target.value)} />
          </Field>
        </div>
      </form>
    </Modal>
  );
}

/**
 * Downloads of a closed period's report (ADR 0017): the customer version for everyone, the internal one for roles that
 * see contract rates and amounts (ADR 0019); it carries only the money the role sees.
 */
function ReportDownloads({ projectId, periodId, internal }: { projectId: string; periodId: string; internal: boolean }) {
  const L = useLabels();
  const toast = useToast();
  const report = useMutation({
    mutationFn: (version: "internal" | "customer") => downloadFile(`/projects/${projectId}/periods/${periodId}/report?version=${version}`, `period-report-${version}.pdf`),
    onError: (e) => toast("error", e.message),
  });
  return (
    <Card>
      <div className="flex flex-wrap items-center justify-between gap-4 px-7 py-5">
        <div className="flex items-center gap-4">
          <span className="grid size-10 shrink-0 place-items-center rounded-full bg-brand-50 text-brand-600">
            <FileText className="size-5" />
          </span>
          <div>
            <h2 className="font-semibold text-ink">{L("period")} report</h2>
            <p className="text-sm text-muted">
              PDF from the frozen snapshot, with progress by {inSentence(L("activity"))} and by item. The {inSentence(L("customer"))} version has no rates, amounts, costs or margins.
            </p>
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <Button loading={report.isPending && report.variables === "customer"} onClick={() => report.mutate("customer")}>
            <FileDown className="size-4" /> {L("customer")} report
          </Button>
          {internal && (
            <Button loading={report.isPending && report.variables === "internal"} onClick={() => report.mutate("internal")}>
              <FileDown className="size-4" /> Internal report
            </Button>
          )}
        </div>
      </div>
    </Card>
  );
}
