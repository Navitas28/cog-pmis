import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { COST_CURVE_LABELS, type GapRuleKey } from "@pmis/shared";
import { CalendarRange, ChevronDown, ChevronRight, Link2, Lock, Pencil, Upload } from "lucide-react";
import { type FormEvent, type ReactNode, useMemo, useState } from "react";
import { Dropdown } from "@/components/dropdown";
import { FixFilterChip, useFixFilter } from "@/components/fix-filter";
import { Page } from "@/components/Page";
import { SCurve } from "@/components/SCurve";
import { Modal, useToast } from "@/components/overlay";
import { Badge, Button, Card, CardBody, CardHeader, EmptyState, ErrorNote, Field, Input, PageLoading, ProgressBar, Segmented, StatTile } from "@/components/ui";
import { useAccess } from "@/features/auth/session";
import { RowCommentsButton } from "@/features/collaboration/CommentsButton";
import { useCommentCounts } from "@/features/collaboration/hooks";
import { DataGapBanner, useGapBlocked } from "@/features/gaps";
import { useProjectId } from "@/features/project/useProject";
import { api } from "@/lib/api";
import { cn } from "@/lib/cn";
import { formatDate, formatMoneyShort, formatPercent } from "@/lib/format";
import { inSentence, useLabels } from "@/lib/labels";
import type { ActivityRow, Baseline, ProgressCurve, ScheduleForecast } from "@/lib/types";
import { ExportButton } from "@/features/exports/ExportButton";
import { sourceFieldList } from "@/features/imports/source-fields";
import { ActivityDetail } from "./ActivityDetail";
import { BuildFromBoqButton, TentativeNote } from "./BuildFromBoq";
import { EditDates } from "./EditDates";
import { delayReason, plannedLine } from "./activity-words";
import { LinkDrawer } from "./LinkDrawer";
import { ImportButton } from "@/features/imports/ImportButton";
import { ImportWizard } from "@/features/imports/ImportWizard";

/**
 * The activities count leaves summaries out (they roll up the activities under them); the summaries the schedule also
 * holds show beside it, so the count agrees with the import's.
 */
function activitiesValue(count: number, summaries: number): ReactNode {
  if (!summaries) return count.toLocaleString("en-IN");
  return (
    <>
      {count.toLocaleString("en-IN")}
      <span className="ml-2 text-[0.8125rem] font-normal text-muted">
        plus {summaries.toLocaleString("en-IN")} {summaries === 1 ? "summary" : "summaries"}
      </span>
    </>
  );
}

export function SchedulePage() {
  const projectId = useProjectId();
  const L = useLabels();
  const { can, sees } = useAccess();
  const canEdit = can("schedule", "edit");
  const canImport = can("schedule", "create");
  const seesValue = sees("contract_money");
  const qc = useQueryClient();
  const activities = useQuery({ queryKey: ["activities", projectId], queryFn: () => api.get<ActivityRow[]>(`/projects/${projectId}/activities`) });
  const baselines = useQuery({ queryKey: ["baselines", projectId], queryFn: () => api.get<Baseline[]>(`/projects/${projectId}/baselines`) });
  const curve = useQuery({ queryKey: ["curve", projectId], queryFn: () => api.get<ProgressCurve>(`/projects/${projectId}/progress/curve`) });
  const forecast = useQuery({ queryKey: ["forecast", projectId], queryFn: () => api.get<ScheduleForecast>(`/projects/${projectId}/schedule/forecast`) });
  const [criticalOnly, setCriticalOnly] = useState(false);
  // A data gap's fix link (/schedule?linked=pending): only the activities the gap counts.
  const fix = useFixFilter("/schedule");
  const [importOpen, setImportOpen] = useState(false);
  // Planned dates are being edited in the activities card.
  const [editing, setEditing] = useState(false);
  const [freezeOpen, setFreezeOpen] = useState(false);
  const [linkFor, setLinkFor] = useState<ActivityRow | null>(null);
  const [detailFor, setDetailFor] = useState<ActivityRow | null>(null);
  // An earlier baseline's curve to compare with; null shows the active one.
  const [compareId, setCompareId] = useState<string | null>(null);
  const compared = useQuery({
    queryKey: ["curve", projectId, compareId],
    queryFn: () => api.get<ProgressCurve>(`/projects/${projectId}/progress/curve?baselineId=${compareId}`),
    enabled: compareId !== null,
  });

  const freezeBlock = useGapBlocked("baseline_save");

  const refresh = async () => {
    await Promise.all(["activities", "baselines", "curve", "forecast", "schedule-origin", "schedule-from-boq"].map((k) => qc.invalidateQueries({ queryKey: [k, projectId] })));
  };

  if (activities.isLoading || baselines.isLoading) return <PageLoading />;
  if (activities.error || baselines.error) return <ErrorNote error={activities.error ?? baselines.error} />;
  const rows = activities.data!;
  const tasks = rows.filter((r) => !r.isSummary);
  const linked = tasks.filter((r) => r.linkCount > 0).length;
  const valued = tasks.some((r) => r.plannedBasis === "value");
  const active = baselines.data!.find((b) => b.active) ?? null;
  const c = curve.data;
  const comparing = compareId !== null && baselines.data!.some((b) => b.id === compareId);
  const shown = comparing ? compared : curve;
  const shownBaseline = (comparing && baselines.data!.find((b) => b.id === compareId)) || active;
  const f = forecast.data;
  // Under a fix link the counts are of the activities it shows, so the chip, the segments and the rows agree.
  const inFilter = fix.rule ? rows.filter((r) => r.gaps.includes(fix.rule!)) : null;
  const allCount = inFilter ? inFilter.length : tasks.length;
  const criticalCount = inFilter ? inFilter.filter((r) => r.critical && !r.isSummary).length : (f?.criticalCount ?? 0);

  return (
    <Page
      title={L("schedule")}
      subtitle={`${L("activity", "many")}, ${inSentence(L("baseline"))} and planned progress`}
      actions={
        <>
          {rows.length > 0 && <ExportButton entity="activity" path={`/projects/${projectId}/activities/export`} filters={{ critical: criticalOnly, gap: fix.rule }} />}
          <ImportButton entity="activity" projectId={projectId} label={`Import ${inSentence(L("schedule"))}`} onDone={refresh} />
          {canEdit && (
            <span className="inline-flex" title={freezeBlock.reason ?? undefined}>
              <Button variant="primary" disabled={!tasks.length || freezeBlock.blocked} onClick={() => setFreezeOpen(true)}>
                <Lock className="size-4" /> Freeze {inSentence(L("baseline"))}
              </Button>
            </span>
          )}
        </>
      }
    >
      <DataGapBanner area="schedule" />
      {rows.length === 0 ? (
        <EmptyState
          icon={CalendarRange}
          title="No schedule yet"
          body={`Import the programme from Excel, MS Project or Primavera P6. ${L("location")} and ${L("boq_item")} columns link each ${inSentence(L("activity"))} to the work it covers.${canImport && can("boq", "view") ? ` Without a programme, build one from the ${inSentence(L("boq"))} with tentative dates.` : ""}`}
          action={
            canImport && (
              <div className="flex flex-wrap justify-center gap-3">
                <Button variant="primary" onClick={() => setImportOpen(true)}>
                  <Upload className="size-4" /> Import {inSentence(L("schedule"))}
                </Button>
                <BuildFromBoqButton projectId={projectId} />
              </div>
            )
          }
        />
      ) : (
        <>
          <TentativeNote projectId={projectId} />
          <div className="grid grid-cols-2 gap-5 xl:grid-cols-4">
            <StatTile tone="lavender" label={L("activity", "many")} value={activitiesValue(tasks.length, rows.length - tasks.length)} sub={`${linked} linked to ${L("boq")} work`} />
            <StatTile tone="blue" label={L("baseline")} value={active ? active.name : "Not frozen"} sub={active ? `Frozen ${formatDate(active.frozenAt)}` : "Freeze to measure delay"} valueTone={active ? undefined : "warn"} />
            <StatTile
              tone="mint"
              label="Projected finish"
              value={formatDate(f?.projectedFinish)}
              valueTone={f?.delayDays && f.delayDays > 0 ? "warn" : undefined}
              sub={f ? delayText(f.delayDays, active ? `the ${inSentence(L("baseline"))}` : "plan") : undefined}
            />
            <StatTile
              tone="peach"
              label="Achieved to date"
              value={formatPercent(c?.achievedPercentToDate)}
              // Weighted by value: with no linked value there is nothing to weigh, and rows show planned percent by time.
              sub={!valued ? "Weighted by value; none linked yet" : c?.plannedPercentToDate == null ? "Weighted by value" : `Planned ${formatPercent(c.plannedPercentToDate)}, weighted by value`}
            />
          </div>

          <Card>
            <CardHeader
              title="Planned S-curve"
              subtitle={
                shownBaseline
                  ? `${shownBaseline.name}: value of linked work spread over planned dates, by month, along the cost loading curves it was frozen with. Percent of all allocated value${seesValue && shown.data && Number(shown.data.unplannedValue) > 0 ? `; ${formatMoneyShort(shown.data.unplannedValue!)} is not in the ${inSentence(L("baseline"))} yet` : ""}.`
                  : undefined
              }
            />
            <CardBody>
              {baselines.data!.length > 1 && (
                <div className="mb-5 w-72">
                  <span className="mb-1 block text-[0.8125rem] text-muted">{L("baseline")} shown</span>
                  <Dropdown
                    ariaLabel={`${L("baseline")} shown`}
                    value={comparing ? compareId : (active?.id ?? null)}
                    onChange={(id) => setCompareId(id === active?.id ? null : id)}
                    options={baselines.data!.map((b) => ({ value: b.id, label: b.name, hint: b.active ? `Active, frozen ${formatDate(b.frozenAt)}` : `Frozen ${formatDate(b.frozenAt)}` }))}
                  />
                </div>
              )}
              {!active ? (
                <EmptyState icon={Lock} title={`No ${inSentence(L("baseline"))} yet`} body={`Freeze the ${inSentence(L("schedule"))} as a ${inSentence(L("baseline"))} to see the planned curve. Later changes to the ${inSentence(L("schedule"))} do not move a frozen ${inSentence(L("baseline"))}.`} />
              ) : shown.error ? (
                <ErrorNote error={shown.error} />
              ) : !shown.data ? (
                <PageLoading />
              ) : shown.data.months.length ? (
                <SCurve curve={shown.data} />
              ) : (
                <EmptyState
                  icon={Lock}
                  title={`${shownBaseline!.name} plans dates only`}
                  body={`None of its ${inSentence(L("activity", "many"))} is linked to work with quantities and rates, so it spreads no value over the months. A ${inSentence(L("project"))} created from a schedule file starts this way. The S-curve appears once a ${inSentence(L("baseline"))} is frozen with linked work that has quantities and rates.`}
                />
              )}
            </CardBody>
          </Card>

          {editing ? (
            <EditDates projectId={projectId} activities={rows} onClose={() => setEditing(false)} onDone={refresh} />
          ) : (
            <Card>
              <CardHeader
                title={L("activity", "many")}
                subtitle={
                  f
                    ? `Projected from progress on the ${f.calendar.name} calendar, as of ${formatDate(f.dataDate)}. Slack is in working days; done % is weighted by the value of linked work.`
                    : `Done % is weighted by the value of linked work.`
                }
                actions={
                  <div className="flex flex-wrap items-center justify-end gap-3">
                    {canEdit && tasks.length > 0 && (
                      <Button onClick={() => setEditing(true)}>
                        <Pencil className="size-4" /> Edit dates
                      </Button>
                    )}
                    <Segmented
                      value={criticalOnly ? "critical" : "all"}
                      onChange={(v) => setCriticalOnly(v === "critical")}
                      options={[
                        { value: "all", label: `All ${allCount}` },
                        { value: "critical", label: `Critical ${criticalCount}` },
                      ]}
                    />
                  </div>
                }
              />
              <CardBody className="px-0 pb-2">
                {fix.rule && (
                  <div className="px-7 pb-4">
                    <FixFilterChip rule={fix.rule} count={allCount} onClear={fix.clear} />
                  </div>
                )}
                <ActivityTable rows={rows} today={f?.dataDate ?? null} criticalOnly={criticalOnly} gap={fix.rule} canEdit={canEdit} seesValue={seesValue} onLink={setLinkFor} onDetail={setDetailFor} />
              </CardBody>
            </Card>
          )}
        </>
      )}

      {importOpen && <ImportWizard entity="activity" projectId={projectId} onClose={() => setImportOpen(false)} onDone={refresh} />}
      {freezeOpen && <FreezeDialog projectId={projectId} baselines={baselines.data!} unlinked={tasks.length - linked} onClose={() => setFreezeOpen(false)} onDone={refresh} />}
      {detailFor && (
        <ActivityDetail
          activity={detailFor}
          canLink={canEdit}
          onClose={() => setDetailFor(null)}
          onLink={() => {
            setLinkFor(detailFor);
            setDetailFor(null);
          }}
        />
      )}
      {linkFor && <LinkDrawer projectId={projectId} activity={linkFor} onClose={() => setLinkFor(null)} onDone={refresh} />}
    </Page>
  );
}

/** "12 days late" against a reference, "On plan" or "3 days early". */
function delayText(days: number | null, against: string) {
  if (days === null) return "No dates yet";
  if (days === 0) return `On ${against}`;
  const n = Math.abs(days);
  return `${n} ${n === 1 ? "day" : "days"} ${days > 0 ? "after" : "ahead of"} ${against}`;
}

const DAY = 86_400_000;
const dayOf = (iso: string) => Date.parse(`${iso}T00:00:00Z`) / DAY;

function ActivityTable({
  rows,
  today,
  criticalOnly,
  gap,
  canEdit,
  seesValue,
  onLink,
  onDetail,
}: {
  rows: ActivityRow[];
  today: string | null;
  criticalOnly: boolean;
  /** A fix-link filter: only the activities this gap rule counts, as a flat list like the critical ones. */
  gap: GapRuleKey | null;
  canEdit: boolean;
  seesValue: boolean;
  onLink: (a: ActivityRow) => void;
  /** Opens the activity's detail: its ids in the schedule file, linked work, codes and UDFs. */
  onDetail: (a: ActivityRow) => void;
}) {
  const L = useLabels();
  const projectId = useProjectId();
  // Every row's comment count from one request.
  const commentCounts = useCommentCounts(projectId, "activity");
  // Summaries below the top level start collapsed so long floor-by-floor programmes stay readable.
  const [collapsed, setCollapsed] = useState<Set<string>>(() => new Set(rows.filter((r) => r.isSummary && r.depth >= 1).map((r) => r.id)));
  const flat = criticalOnly || gap !== null;
  const visible = useMemo(() => {
    if (criticalOnly || gap) return rows.filter((r) => (!criticalOnly || (r.critical && !r.isSummary)) && (!gap || r.gaps.includes(gap)));
    const hidden = new Set<string>();
    for (const r of rows) if (r.parentId && (collapsed.has(r.parentId) || hidden.has(r.parentId))) hidden.add(r.id);
    return rows.filter((r) => !hidden.has(r.id));
  }, [rows, collapsed, criticalOnly, gap]);
  // One time scale for every row: from the earliest to the latest baseline or projected date.
  const scale = useMemo(() => {
    const days = rows.flatMap((r) => [r.baselineStart ?? r.plannedStart, r.baselineFinish ?? r.plannedFinish, r.projectedStart, r.projectedFinish]).filter((d): d is string => !!d).map(dayOf);
    if (!days.length) return null;
    const from = Math.min(...days);
    const to = Math.max(...days) + 1;
    return { from, span: Math.max(1, to - from), first: Math.min(...days), last: Math.max(...days) };
  }, [rows]);
  const toggle = (id: string) =>
    setCollapsed((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
  const pos = (start: string, finish: string) => {
    const left = ((dayOf(start) - scale!.from) / scale!.span) * 100;
    const width = ((dayOf(finish) + 1 - dayOf(start)) / scale!.span) * 100;
    return { left: `${left}%`, width: `max(${width}%, 3px)` };
  };
  const monthOf = (day: number) => new Date(day * DAY).toLocaleDateString("en-IN", { month: "short", year: "numeric", timeZone: "UTC" });

  if (!visible.length)
    return (
      <p className="px-7 py-6 text-sm text-muted">
        {gap && !criticalOnly ? "Nothing left to fix here." : `No ${inSentence(L("activity", "many"))} on the critical path${gap ? " among these" : ""}.`}
      </p>
    );
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[66rem] text-sm">
        <thead className="whitespace-nowrap border-y border-line bg-[#fafafc] text-left text-[0.8125rem] font-semibold text-muted">
          <tr>
            {/* Wide enough for a name such as "Site works and foundations" on a 1366 px laptop screen. */}
            <th className="w-[30%] min-w-[19.5rem] py-3 pl-7 pr-3">{L("activity")}</th>
            <th className="px-3 py-3">Projected dates</th>
            <th className="w-[9rem] min-w-[9rem] px-3 py-3">
              {scale && (
                <div className="flex justify-between gap-3 font-normal">
                  <span>{monthOf(scale.first)}</span>
                  <span>{monthOf(scale.last)}</span>
                </div>
              )}
            </th>
            <th className="px-3 py-3">Delay</th>
            <th className="px-3 py-3">Done vs planned</th>
            <th className="px-5 py-3" />
          </tr>
        </thead>
        <tbody>
          {visible.map((r) => {
            const behind = r.plannedPercent !== null && r.donePercent !== null && r.plannedPercent - r.donePercent >= 10;
            const baseStart = r.baselineStart ?? r.plannedStart;
            const baseFinish = r.baselineFinish ?? r.plannedFinish;
            const moved = r.projectedStart !== baseStart || r.projectedFinish !== baseFinish;
            return (
              <tr key={r.id} className={cn("h-[3.25rem] border-b border-line last:border-b-0 hover:bg-slate-50", r.isSummary && "bg-slate-50/50")} aria-label={r.name}>
                {/* max-w-0 lets the column keep its share: long names and notes truncate instead of widening the table. */}
                <td className="max-w-0 py-2.5 pl-7 pr-3">
                  <div className="flex min-w-0 items-center gap-2" style={{ paddingLeft: flat ? 0 : r.depth * 20 }}>
                    {r.isSummary ? (
                      <button onClick={() => toggle(r.id)} className="rounded p-0.5 text-muted hover:bg-slate-200" aria-label={collapsed.has(r.id) ? `Expand ${r.name}` : `Collapse ${r.name}`}>
                        {collapsed.has(r.id) ? <ChevronRight className="size-4" /> : <ChevronDown className="size-4" />}
                      </button>
                    ) : (
                      <span className="w-5 shrink-0" />
                    )}
                    <span className="tabular min-w-12 shrink-0 whitespace-nowrap text-[0.8125rem] text-muted">{r.code}</span>
                    <button
                      type="button"
                      onClick={() => onDetail(r)}
                      aria-label={`Details of ${r.name}`}
                      title={r.name}
                      className={cn("min-w-0 truncate text-left decoration-brand-300 underline-offset-4 hover:text-brand-700 hover:underline", r.isSummary && "font-semibold")}
                    >
                      {r.name}
                    </button>
                  </div>
                  {rowNote(r) && (
                    <p className="mt-0.5 truncate text-xs text-muted" title={rowNote(r)} style={{ paddingLeft: (flat ? 0 : r.depth * 20) + 84 }}>
                      {rowNote(r)}
                    </p>
                  )}
                </td>
                <td className="tabular whitespace-nowrap px-3 py-2.5">
                  {r.projectedStart ? `${formatDate(r.projectedStart)} - ${formatDate(r.projectedFinish)}` : "-"}
                  {baseStart && moved && (
                    <p className="text-xs text-muted">
                      {r.baselineStart ? L("baseline") : "Planned"} {formatDate(baseStart)} - {formatDate(baseFinish)}
                    </p>
                  )}
                </td>
                <td className="px-3 py-2.5">
                  {scale && (
                    <div className="relative h-7" aria-label={`Timeline of ${r.name}`}>
                      {today && dayOf(today) >= scale.from && dayOf(today) <= scale.from + scale.span && (
                        <div className="absolute inset-y-0 w-px bg-brand-300" style={{ left: `${((dayOf(today) - scale.from) / scale.span) * 100}%` }} title={`Today, ${formatDate(today)}`} />
                      )}
                      {baseStart && baseFinish && (
                        <div className="absolute bottom-0.5 h-1 rounded-full bg-slate-300" style={pos(baseStart, baseFinish)} title={`${r.baselineStart ? L("baseline") : "Planned"} ${formatDate(baseStart)} - ${formatDate(baseFinish)}`} />
                      )}
                      {r.projectedStart && r.projectedFinish && (
                        <div
                          data-testid="projected-bar"
                          className={cn(
                            "absolute top-1 rounded-full",
                            r.isSummary ? "h-2" : "h-3",
                            r.critical ? "bg-red-500" : r.status === "done" ? "bg-brand-300" : r.isSummary ? "bg-ink/60" : "bg-brand-600",
                          )}
                          style={pos(r.projectedStart, r.projectedFinish)}
                          title={`Projected ${formatDate(r.projectedStart)} - ${formatDate(r.projectedFinish)}`}
                        />
                      )}
                    </div>
                  )}
                </td>
                <td className="whitespace-nowrap px-3 py-2.5">
                  <DelayCell row={r} />
                </td>
                <td className="px-3 py-1.5">
                  {r.donePercent !== null ? (
                    <>
                      <div className="flex w-[9rem] items-center gap-2.5">
                        <ProgressBar value={r.donePercent} planned={r.plannedPercent ?? undefined} className="flex-1" />
                        <span className={cn("tabular w-10 text-right text-[0.8125rem]", behind ? "text-warn" : "text-muted")}>{r.donePercent.toFixed(0)}%</span>
                      </div>
                      {seesValue && <p className="tabular mt-1 text-xs text-muted">of {formatMoneyShort(r.value)}</p>}
                    </>
                  ) : (
                    <span className="block w-[9rem] text-[0.8125rem] text-muted" title={r.plannedBasis === "time" ? "No linked value: the share of its dates gone by" : undefined}>
                      {plannedLine(r)}
                    </span>
                  )}
                </td>
                <td className="whitespace-nowrap py-1.5 pl-3 pr-5 text-right">
                  {canEdit && !r.isSummary && (
                    <Button size="sm" variant="ghost" onClick={() => onLink(r)} aria-label={`Link work to ${r.name}`}>
                      <Link2 className="size-4" /> {r.linkCount ? `${r.linkCount} linked` : "Link work"}
                    </Button>
                  )}
                  <RowCommentsButton entityType="activity" entityId={r.id} name={r.name} count={commentCounts.data?.[r.id] ?? 0} />
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

/** The line under an activity: its predecessors, owner, curve and the activity codes of its schedule file. */
function rowNote(r: ActivityRow): string {
  const codes = sourceFieldList(r.sourceFields).filter((x) => x.kind === "code");
  return [
    r.predecessors.length ? `After ${r.predecessors.join(", ")}` : null,
    r.owner,
    r.costCurve ? `${COST_CURVE_LABELS[r.costCurve]} cost loading` : null,
    ...codes.map((x) => `${x.name}: ${x.value}`),
  ]
    .filter(Boolean)
    .join(" · ");
}

/**
 * Delay against the baseline finish, with slack or the critical flag under it. Work pushed by a predecessor says so
 * under the delay instead, the critical flag beside the delay and the slack in the tooltip.
 */
function DelayCell({ row: r }: { row: ActivityRow }) {
  if (r.delayDays === null) return <span className="text-muted">-</span>;
  const n = Math.abs(r.delayDays);
  const days = `${n} ${n === 1 ? "day" : "days"}`;
  const delay = <span className={cn("tabular", r.delayDays > 0 ? "font-medium text-warn" : r.delayDays < 0 ? "text-ok" : "text-muted")}>{r.delayDays > 0 ? `${days} late` : r.delayDays < 0 ? `${days} early` : "On time"}</span>;
  const reason = delayReason(r);
  if (reason) {
    const slack = r.slackDays !== null ? `Slack ${r.slackDays} ${r.slackDays === 1 ? "day" : "days"}` : undefined;
    return (
      <div className="text-[0.8125rem]" title={slack}>
        <p className="flex items-center gap-1.5">
          {delay}
          {r.critical && <Badge tone="bad">Critical</Badge>}
        </p>
        <p className="text-xs text-muted">{reason}</p>
      </div>
    );
  }
  return (
    <div className="text-[0.8125rem]">
      <p>{delay}</p>
      {r.status === "done" ? (
        <p className="text-xs text-muted">Done</p>
      ) : r.critical ? (
        <Badge tone="bad" className="mt-0.5">
          Critical
        </Badge>
      ) : (
        r.slackDays !== null && <p className="tabular text-xs text-muted">Slack {r.slackDays} {r.slackDays === 1 ? "day" : "days"}</p>
      )}
    </div>
  );
}

function FreezeDialog({ projectId, baselines, unlinked, onClose, onDone }: { projectId: string; baselines: Baseline[]; unlinked: number; onClose: () => void; onDone: () => Promise<void> }) {
  const L = useLabels();
  const toast = useToast();
  const [name, setName] = useState(baselines.length ? `Revised baseline ${baselines.length}` : "Contract baseline");
  const freeze = useMutation({
    mutationFn: () => api.post<{ name: string; plannedValue: string | null; activitiesWithoutValue: number }>(`/projects/${projectId}/baselines`, { name }),
    onSuccess: async (b) => {
      toast("ok", b.plannedValue === null ? `${b.name} frozen` : `${b.name} frozen: ${formatMoneyShort(b.plannedValue)} planned`);
      await onDone();
      onClose();
    },
    onError: (e) => toast("error", e.message),
  });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    freeze.mutate();
  };
  return (
    <Modal
      open
      onClose={onClose}
      title={`Freeze ${inSentence(L("baseline"))}`}
      subtitle={`Planned ${inSentence(L("progress"))}, the planned S-curve and delay are measured against the active ${inSentence(L("baseline"))}.`}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" type="submit" form="freeze-form" loading={freeze.isPending}>
            Freeze
          </Button>
        </>
      }
    >
      <form id="freeze-form" onSubmit={submit} className="space-y-5">
        <Field label="Name">
          <Input value={name} onChange={(e) => setName(e.target.value)} maxLength={100} required autoFocus />
        </Field>
        {unlinked > 0 && (
          <p className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
            {unlinked} {unlinked === 1 ? inSentence(L("activity")) : inSentence(L("activity", "many"))} have no linked {L("boq")} work, so they add no value to the planned curve.
          </p>
        )}
        {baselines.length > 0 && (
          <div>
            <p className="mb-2 text-sm font-medium">Earlier {inSentence(L("baseline", "many"))} are kept for comparison</p>
            <ul className="divide-y divide-line rounded-xl border border-line text-sm">
              {baselines.map((b) => (
                <li key={b.id} className="flex items-center justify-between gap-3 px-4 py-2.5">
                  <span className="font-medium">{b.name}</span>
                  <span className="flex items-center gap-2 text-muted">
                    {formatDate(b.frozenAt)}
                    {b.plannedValue !== null && ` · ${formatMoneyShort(b.plannedValue)}`}
                    {b.active && <Badge tone="ok">Active</Badge>}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        )}
      </form>
    </Modal>
  );
}
