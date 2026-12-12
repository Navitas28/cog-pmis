import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { COST_CURVE_LABELS } from "@pmis/shared";
import { CalendarRange, ChevronDown, ChevronRight, Link2, Lock, Upload } from "lucide-react";
import { type FormEvent, useMemo, useState } from "react";
import { Dropdown } from "@/components/dropdown";
import { Page } from "@/components/Page";
import { SCurve } from "@/components/SCurve";
import { Modal, useToast } from "@/components/overlay";
import { Badge, Button, Card, CardBody, CardHeader, EmptyState, ErrorNote, Field, Input, PageLoading, ProgressBar, StatTile } from "@/components/ui";
import { useMe } from "@/features/auth/session";
import { useProjectId } from "@/features/project/useProject";
import { api } from "@/lib/api";
import { cn } from "@/lib/cn";
import { formatDate, formatMoneyShort, formatPercent } from "@/lib/format";
import { inSentence, useLabels } from "@/lib/labels";
import type { ActivityRow, Baseline, ProgressCurve } from "@/lib/types";
import { LinkDrawer } from "./LinkDrawer";
import { ScheduleImport } from "./ScheduleImport";

export function SchedulePage() {
  const projectId = useProjectId();
  const L = useLabels();
  const { data: me } = useMe();
  const canEdit = me?.role !== "site_engineer";
  const qc = useQueryClient();
  const activities = useQuery({ queryKey: ["activities", projectId], queryFn: () => api.get<ActivityRow[]>(`/projects/${projectId}/activities`) });
  const baselines = useQuery({ queryKey: ["baselines", projectId], queryFn: () => api.get<Baseline[]>(`/projects/${projectId}/baselines`) });
  const curve = useQuery({ queryKey: ["curve", projectId], queryFn: () => api.get<ProgressCurve>(`/projects/${projectId}/progress/curve`) });
  const [importOpen, setImportOpen] = useState(false);
  const [freezeOpen, setFreezeOpen] = useState(false);
  const [linkFor, setLinkFor] = useState<ActivityRow | null>(null);
  // An earlier baseline's curve to compare with; null shows the active one.
  const [compareId, setCompareId] = useState<string | null>(null);
  const compared = useQuery({
    queryKey: ["curve", projectId, compareId],
    queryFn: () => api.get<ProgressCurve>(`/projects/${projectId}/progress/curve?baselineId=${compareId}`),
    enabled: compareId !== null,
  });

  const refresh = async () => {
    await Promise.all(["activities", "baselines", "curve"].map((k) => qc.invalidateQueries({ queryKey: [k, projectId] })));
  };

  if (activities.isLoading || baselines.isLoading) return <PageLoading />;
  if (activities.error || baselines.error) return <ErrorNote error={activities.error ?? baselines.error} />;
  const rows = activities.data!;
  const tasks = rows.filter((r) => !r.isSummary);
  const linked = tasks.filter((r) => r.linkCount > 0).length;
  const active = baselines.data!.find((b) => b.active) ?? null;
  const c = curve.data;
  const comparing = compareId !== null && baselines.data!.some((b) => b.id === compareId);
  const shown = comparing ? compared : curve;
  const shownBaseline = (comparing && baselines.data!.find((b) => b.id === compareId)) || active;

  return (
    <Page
      title="Schedule"
      subtitle={`${L("activity", "many")}, ${inSentence(L("baseline"))} and planned progress`}
      actions={
        canEdit && (
          <>
            <Button onClick={() => setImportOpen(true)}>
              <Upload className="size-4" /> Import schedule
            </Button>
            <Button variant="primary" disabled={!tasks.length} onClick={() => setFreezeOpen(true)}>
              <Lock className="size-4" /> Freeze {inSentence(L("baseline"))}
            </Button>
          </>
        )
      }
    >
      {rows.length === 0 ? (
        <EmptyState
          icon={CalendarRange}
          title="No schedule yet"
          body="Import the programme from Excel or MS Project (XML). Location and BOQ item columns link each activity to the work it covers."
          action={
            canEdit && (
              <Button variant="primary" onClick={() => setImportOpen(true)}>
                Import schedule
              </Button>
            )
          }
        />
      ) : (
        <>
          <div className="grid grid-cols-2 gap-5 xl:grid-cols-4">
            <StatTile tone="lavender" label={L("activity", "many")} value={tasks.length} sub={`${linked} linked to ${L("boq")} work`} />
            <StatTile tone="blue" label={L("baseline")} value={active ? active.name : "Not frozen"} sub={active ? `Frozen ${formatDate(active.frozenAt)}` : "Freeze to measure delay"} valueTone={active ? undefined : "warn"} />
            <StatTile tone="mint" label="Planned to date" value={formatPercent(c?.plannedPercentToDate)} sub={active ? `${formatMoneyShort(active.plannedValue)} cost-loaded` : "Needs a baseline"} />
            <StatTile tone="peach" label="Achieved to date" value={formatPercent(c?.achievedPercentToDate)} sub="Weighted by value" />
          </div>

          <Card>
            <CardHeader
              title="Planned S-curve"
              subtitle={
                shownBaseline
                  ? `${shownBaseline.name}: value of linked work spread over planned dates, by month, along the cost loading curves it was frozen with. Percent of all allocated value${shown.data && Number(shown.data.unplannedValue) > 0 ? `; ${formatMoneyShort(shown.data.unplannedValue!)} is not in the ${inSentence(L("baseline"))} yet` : ""}.`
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
                <EmptyState icon={Lock} title={`No ${inSentence(L("baseline"))} yet`} body="Freeze the schedule as a baseline to see the planned curve. Later changes to the schedule do not move a frozen baseline." />
              ) : shown.error ? (
                <ErrorNote error={shown.error} />
              ) : shown.data && shown.data.months.length ? (
                <SCurve curve={shown.data} />
              ) : (
                <PageLoading />
              )}
            </CardBody>
          </Card>

          <Card>
            <CardHeader title={L("activity", "many")} subtitle={`${tasks.length} ${inSentence(L("activity", "many"))}. Done % is weighted by the value of linked work.`} />
            <CardBody className="px-0 pb-2">
              <ActivityTable rows={rows} canEdit={canEdit} onLink={setLinkFor} />
            </CardBody>
          </Card>
        </>
      )}

      {importOpen && <ScheduleImport projectId={projectId} onClose={() => setImportOpen(false)} onDone={refresh} />}
      {freezeOpen && <FreezeDialog projectId={projectId} baselines={baselines.data!} unlinked={tasks.length - linked} onClose={() => setFreezeOpen(false)} onDone={refresh} />}
      {linkFor && <LinkDrawer projectId={projectId} activity={linkFor} onClose={() => setLinkFor(null)} onDone={refresh} />}
    </Page>
  );
}

function ActivityTable({ rows, canEdit, onLink }: { rows: ActivityRow[]; canEdit: boolean; onLink: (a: ActivityRow) => void }) {
  const L = useLabels();
  // Summaries below the top level start collapsed so long floor-by-floor programmes stay readable.
  const [collapsed, setCollapsed] = useState<Set<string>>(() => new Set(rows.filter((r) => r.isSummary && r.depth >= 1).map((r) => r.id)));
  const visible = useMemo(() => {
    const hidden = new Set<string>();
    for (const r of rows) if (r.parentId && (collapsed.has(r.parentId) || hidden.has(r.parentId))) hidden.add(r.id);
    return rows.filter((r) => !hidden.has(r.id));
  }, [rows, collapsed]);
  const toggle = (id: string) =>
    setCollapsed((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });

  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[68.75rem] text-sm">
        <thead className="whitespace-nowrap border-y border-line bg-[#fafafc] text-left text-[0.8125rem] font-semibold text-muted">
          <tr>
            <th className="w-[38%] px-7 py-3">{L("activity")}</th>
            <th className="px-3 py-3">Planned dates</th>
            <th className="px-3 py-3">Owner</th>
            <th className="px-3 py-3 text-right">Linked work</th>
            <th className="px-3 py-3">Done vs planned</th>
            <th className="px-7 py-3" />
          </tr>
        </thead>
        <tbody>
          {visible.map((r) => {
            const behind = r.plannedPercent !== null && r.donePercent !== null && r.plannedPercent - r.donePercent >= 10;
            return (
              <tr key={r.id} className={cn("h-[3.25rem] border-b border-line last:border-b-0 hover:bg-slate-50", r.isSummary && "bg-slate-50/50")} aria-label={r.name}>
                <td className="px-7 py-2.5">
                  <div className="flex min-w-0 items-center gap-2" style={{ paddingLeft: r.depth * 20 }}>
                    {r.isSummary ? (
                      <button onClick={() => toggle(r.id)} className="rounded p-0.5 text-muted hover:bg-slate-200" aria-label={collapsed.has(r.id) ? `Expand ${r.name}` : `Collapse ${r.name}`}>
                        {collapsed.has(r.id) ? <ChevronRight className="size-4" /> : <ChevronDown className="size-4" />}
                      </button>
                    ) : (
                      <span className="w-5 shrink-0" />
                    )}
                    <span className="tabular w-12 shrink-0 text-[0.8125rem] text-muted">{r.wbs}</span>
                    <span className={cn("truncate", r.isSummary && "font-semibold")}>{r.name}</span>
                  </div>
                  {r.predecessors.length > 0 && <p className="mt-0.5 truncate text-xs text-muted" style={{ paddingLeft: r.depth * 20 + 84 }}>After {r.predecessors.join(", ")}</p>}
                </td>
                <td className="tabular whitespace-nowrap px-3 py-2.5">
                  {formatDate(r.baselineStart ?? r.plannedStart)} - {formatDate(r.baselineFinish ?? r.plannedFinish)}
                  {r.baselineStart && (r.baselineStart !== r.plannedStart || r.baselineFinish !== r.plannedFinish) && (
                    <p className="text-xs text-warn">
                      Now {formatDate(r.plannedStart)} - {formatDate(r.plannedFinish)}
                    </p>
                  )}
                </td>
                <td className="truncate px-3 py-2.5 text-muted">{r.owner ?? "-"}</td>
                <td className="tabular whitespace-nowrap px-3 py-2.5 text-right">
                  {Number(r.value) > 0 ? formatMoneyShort(r.value) : <span className="text-muted">{r.isSummary ? "-" : "Not linked"}</span>}
                  {r.costCurve && (
                    <p className="text-xs text-muted" title={`Cost loading curve from the next ${inSentence(L("baseline"))} frozen`}>
                      {COST_CURVE_LABELS[r.costCurve]}
                    </p>
                  )}
                </td>
                <td className="px-3 py-1.5">
                  {r.donePercent !== null ? (
                    <div className="flex w-[13.75rem] items-center gap-3">
                      <ProgressBar value={r.donePercent} planned={r.plannedPercent ?? undefined} className="flex-1" />
                      <span className={cn("tabular w-12 text-right text-[0.8125rem]", behind ? "text-warn" : "text-muted")}>{r.donePercent.toFixed(0)}%</span>
                    </div>
                  ) : (
                    <span className="text-[0.8125rem] text-muted">Planned {formatPercent(r.plannedPercent, 0)}</span>
                  )}
                </td>
                <td className="whitespace-nowrap px-7 py-1.5 text-right">
                  {canEdit && !r.isSummary && (
                    <Button size="sm" variant="ghost" onClick={() => onLink(r)} aria-label={`Link work to ${r.name}`}>
                      <Link2 className="size-4" /> {r.linkCount ? `${r.linkCount} linked` : "Link work"}
                    </Button>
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

function FreezeDialog({ projectId, baselines, unlinked, onClose, onDone }: { projectId: string; baselines: Baseline[]; unlinked: number; onClose: () => void; onDone: () => Promise<void> }) {
  const L = useLabels();
  const toast = useToast();
  const [name, setName] = useState(baselines.length ? `Revised baseline ${baselines.length}` : "Contract baseline");
  const freeze = useMutation({
    mutationFn: () => api.post<{ name: string; plannedValue: string; activitiesWithoutValue: number }>(`/projects/${projectId}/baselines`, { name }),
    onSuccess: async (b) => {
      toast("ok", `${b.name} frozen: ${formatMoneyShort(b.plannedValue)} planned`);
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
      subtitle="Planned progress, the planned S-curve and delay are measured against the active baseline."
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
                    {formatDate(b.frozenAt)} · {formatMoneyShort(b.plannedValue)}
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
