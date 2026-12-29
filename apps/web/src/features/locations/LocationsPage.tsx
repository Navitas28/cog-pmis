import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { formatChainage, formatChainageRange, type GapRuleKey, getPack, parseChainage, type VerticalPack } from "@pmis/shared";
import { ChevronDown, ChevronRight, Copy, MapPinned, Pencil, Plus, Scissors, Trash2 } from "lucide-react";
import { type FormEvent, useMemo, useState } from "react";
import { FixFilterChip, useFixFilter } from "@/components/fix-filter";
import { Page } from "@/components/Page";
import { Modal, useToast } from "@/components/overlay";
import { Badge, Button, Card, CardBody, CardHeader, EmptyState, ErrorNote, Field, Input, PageLoading, Select, StatTile } from "@/components/ui";
import { useAccess } from "@/features/auth/session";
import { ExportButton } from "@/features/exports/ExportButton";
import { ImportButton } from "@/features/imports/ImportButton";
import { DataGapBanner } from "@/features/gaps";
import { useProject, useProjectId } from "@/features/project/useProject";
import { api } from "@/lib/api";
import { cn } from "@/lib/cn";
import { keepWithAncestors } from "@/lib/fix-links";
import { inSentence, useLabels } from "@/lib/labels";
import type { LocationRow } from "@/lib/types";
import { type ChainageRun, chainageRuns } from "./chainage-runs";

type Dialog =
  | { kind: "add"; parent: LocationRow | null }
  | { kind: "rename"; node: LocationRow }
  | { kind: "duplicate"; node: LocationRow }
  | { kind: "split"; node: LocationRow }
  | { kind: "delete"; node: LocationRow };

export function LocationsPage() {
  const projectId = useProjectId();
  const project = useProject();
  const L = useLabels();
  const { can } = useAccess();
  const locations = useQuery({ queryKey: ["locations", projectId], queryFn: () => api.get<LocationRow[]>(`/projects/${projectId}/locations`) });
  const [dialog, setDialog] = useState<Dialog | null>(null);
  // A data gap's fix link (/locations?allocations=none): only the locations the gap counts, each under its parents.
  const fix = useFixFilter("/locations");

  if (project.isLoading || locations.isLoading) return <PageLoading />;
  if (project.error || locations.error) return <ErrorNote error={project.error ?? locations.error} />;
  const pack = getPack(project.data!.vertical);
  const rows = locations.data!;
  const isRoad = pack.layers.length > 0;

  const countBy = (t: string) => rows.filter((r) => r.nodeType === t).length;
  const tiles = pack.nodeTypes.slice(0, 4).map((t) => ({ label: L(t.key, "many"), value: countBy(t.key) }));
  const tones = ["lavender", "blue", "mint", "peach"] as const;

  return (
    <Page
      title={L("location", "many")}
      subtitle={isRoad ? `${listOf(pack.nodeTypes.slice(0, 3).map((t) => L(t.key, "many")))} along the ${inSentence(L("chainage"))}` : `Break the ${inSentence(L(pack.rootNodeType))} down to the level where work is tracked`}
      actions={
        <>
          <ImportButton entity="location_node" projectId={projectId} invalidate={["locations", projectId]} />
          {rows.length > 0 && <ExportButton entity="location_node" path={`/projects/${projectId}/locations/export`} filters={{ gap: fix.rule }} />}
          {can("locations", "create") && (
            <Button variant="primary" onClick={() => setDialog({ kind: "add", parent: null })}>
              <Plus className="size-4" /> Add {inSentence(L(pack.rootNodeType))}
            </Button>
          )}
        </>
      }
    >
      <DataGapBanner area="locations" />
      <div className="grid grid-cols-2 gap-5 xl:grid-cols-4">
        {tiles.map((t, i) => (
          <StatTile key={t.label} tone={tones[i]!} label={t.label} value={t.value} />
        ))}
      </div>

      {isRoad && rows.some((r) => r.fromChainage !== null) && (
        <Card>
          <CardHeader title={`${L("chainage")} map`} subtitle="Each bar is drawn to scale along the road" />
          <CardBody>
            <ChainageStrip rows={rows} pack={pack} />
          </CardBody>
        </Card>
      )}

      <Card>
        <CardHeader title={isRoad ? `All ${inSentence(L("location", "many"))}` : `${L("location")} tree`} subtitle={can("locations", "edit") ? "Hover a row for actions" : undefined} />
        <CardBody>
          {rows.length === 0 ? (
            <EmptyState
              icon={MapPinned}
              title={`No ${inSentence(L("location", "many"))} yet`}
              body={`Start with a ${inSentence(L(pack.rootNodeType))}, then add what sits inside it.`}
              action={
                can("locations", "create") && (
                  <Button variant="primary" onClick={() => setDialog({ kind: "add", parent: null })}>
                    Add {inSentence(L(pack.rootNodeType))}
                  </Button>
                )
              }
            />
          ) : (
            <>
              {fix.rule && (
                <div className="mb-4">
                  <FixFilterChip rule={fix.rule} count={rows.filter((r) => r.gaps.includes(fix.rule!)).length} onClear={fix.clear} />
                </div>
              )}
              <LocationTree key={fix.rule ?? "all"} rows={rows} pack={pack} gap={fix.rule} onAction={setDialog} />
            </>
          )}
        </CardBody>
      </Card>

      {dialog && <LocationDialog dialog={dialog} rows={rows} pack={pack} projectId={projectId} onClose={() => setDialog(null)} />}
    </Page>
  );
}

/** "Packages, stretches and segments": labels as a list, the first as it starts a sentence, the rest inside it. */
function listOf(labels: string[]) {
  const [first, ...rest] = labels;
  if (!first) return "";
  const inner = rest.map(inSentence);
  return inner.length ? `${[first, ...inner.slice(0, -1)].join(", ")} and ${inner.at(-1)}` : first;
}

/** `gap`: a fix-link filter, showing only the locations that gap rule counts, under their parents, all open. */
function LocationTree({ rows, pack, gap, onAction }: { rows: LocationRow[]; pack: VerticalPack; gap: GapRuleKey | null; onAction: (d: Dialog) => void }) {
  const L = useLabels();
  const { can } = useAccess();
  const [canCreate, canEdit, canDelete] = [can("locations", "create"), can("locations", "edit"), can("locations", "delete")];
  const children = useMemo(() => {
    const m = new Map<string | null, LocationRow[]>();
    for (const r of rows) {
      const k = r.parentId;
      if (!m.has(k)) m.set(k, []);
      m.get(k)!.push(r);
    }
    return m;
  }, [rows]);
  const keep = useMemo(() => (gap ? keepWithAncestors(rows, (r) => r.gaps.includes(gap)) : null), [rows, gap]);
  // Collapse levels deeper than 2 by default so long floor lists do not flood the page; a filtered tree starts open.
  const [collapsed, setCollapsed] = useState<Set<string>>(() => (gap ? new Set() : new Set(rows.filter((r) => r.depth >= 2 && children.has(r.id)).map((r) => r.id))));
  const toggle = (id: string) =>
    setCollapsed((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
  const hasChainage = rows.some((r) => r.fromChainage !== null);

  const out: React.ReactNode[] = [];
  const walk = (parentId: string | null) => {
    for (const r of children.get(parentId) ?? []) {
      if (keep && !keep.has(r.id)) continue;
      const kids = (children.get(r.id) ?? []).filter((k) => !keep || keep.has(k.id));
      const typeDef = pack.nodeTypes.find((t) => t.key === r.nodeType);
      out.push(
        <div key={r.id} role="group" aria-label={r.name} className="group flex items-center gap-3 border-b border-line px-3 py-2.5 last:border-b-0 hover:bg-slate-50">
          <div className="flex min-w-0 flex-1 items-center gap-2" style={{ paddingLeft: r.depth * 24 }}>
            {kids.length > 0 ? (
              <button onClick={() => toggle(r.id)} className="rounded p-0.5 text-muted hover:bg-slate-200" aria-label={collapsed.has(r.id) ? "Expand" : "Collapse"}>
                {collapsed.has(r.id) ? <ChevronRight className="size-4" /> : <ChevronDown className="size-4" />}
              </button>
            ) : (
              <span className="w-5" />
            )}
            <span className="truncate text-[0.9375rem] font-medium">{r.name}</span>
            <span className="text-[0.8125rem] text-muted">{r.code}</span>
            {kids.length > 0 && collapsed.has(r.id) && <span className="text-[0.8125rem] text-muted">· {kids.length} inside</span>}
          </div>
          {hasChainage && (
            <span className="tabular w-44 text-right text-sm text-muted">
              {r.fromChainage !== null ? (r.fromChainage === r.toChainage ? `at ${formatChainage(Number(r.fromChainage))}` : `${formatChainage(Number(r.fromChainage))} to ${formatChainage(Number(r.toChainage))}`) : ""}
            </span>
          )}
          <span className="w-28">
            <Badge tone="brand">{L(r.nodeType)}</Badge>
          </span>
          <span className="tabular w-28 text-right text-[0.8125rem] text-muted">{r.allocationCount > 0 ? `${r.allocationCount} ${L("boq")} ${r.allocationCount === 1 ? "line" : "lines"}` : ""}</span>
          <div className="flex w-40 justify-end gap-1 opacity-0 transition-opacity group-hover:opacity-100 focus-within:opacity-100">
            {canCreate && typeDef && typeDef.children.length > 0 && <IconBtn title="Add inside" onClick={() => onAction({ kind: "add", parent: r })} icon={Plus} />}
            {canCreate && r.fromChainage !== null && r.fromChainage !== r.toChainage && typeDef?.children.some((c) => pack.nodeTypes.find((t) => t.key === c)?.linear) && <IconBtn title="Split by length" onClick={() => onAction({ kind: "split", node: r })} icon={Scissors} />}
            {/* A copy of a node on the chainage would lie over the same chainage, so only tree levels are duplicated. */}
            {canCreate && !typeDef?.linear && r.fromChainage === null && <IconBtn title="Duplicate" onClick={() => onAction({ kind: "duplicate", node: r })} icon={Copy} />}
            {canEdit && <IconBtn title="Rename" onClick={() => onAction({ kind: "rename", node: r })} icon={Pencil} />}
            {canDelete && <IconBtn title="Delete" onClick={() => onAction({ kind: "delete", node: r })} icon={Trash2} danger />}
          </div>
        </div>,
      );
      if (!collapsed.has(r.id)) walk(r.id);
    }
  };
  walk(null);
  if (!out.length) return <p className="py-2 text-sm text-muted">Nothing left to fix here.</p>;
  return <div className="rounded-xl border border-line">{out}</div>;
}

function IconBtn({ title, onClick, icon: Icon, danger }: { title: string; onClick: () => void; icon: typeof Plus; danger?: boolean }) {
  return (
    <button title={title} aria-label={title} onClick={onClick} className={cn("rounded-lg border border-line bg-white p-1.5 text-slate-600 hover:border-slate-300", danger ? "hover:text-bad" : "hover:text-brand-600")}>
      <Icon className="size-4" />
    </button>
  );
}

/**
 * Packages, stretches and structures drawn to scale along the chainage: a line per type over a range, one for the
 * types at a point. Packages that use the same chainage are drawn one below the other on the same scale (chainageRuns).
 */
function ChainageStrip({ rows, pack }: { rows: LocationRow[]; pack: VerticalPack }) {
  const L = useLabels();
  const runs = chainageRuns(rows);
  const min = Math.min(...runs.map((r) => r.from));
  const max = Math.max(...runs.map((r) => r.to));
  const span = Math.max(1, max - min);
  const pct = (m: number) => `${((m - min) / span) * 100}%`;
  // Round tick spacing (1, 2, 5, 10 km ...) so labels read 0+000, 2+000, 4+000.
  const rawStep = span / 6;
  const mag = 10 ** Math.floor(Math.log10(rawStep));
  const step = [1, 2, 5, 10].map((m) => m * mag).find((s) => s >= rawStep) ?? rawStep;
  const ticks: number[] = [];
  for (let t = Math.ceil(min / step) * step; t <= max + 1e-6; t += step) ticks.push(t);

  return (
    <div className="space-y-3">
      {runs.map((run) =>
        run.name === null ? (
          <ChainageRunLines key={run.key} run={run} pack={pack} pct={pct} />
        ) : (
          <div key={run.key} role="group" aria-label={`${run.name} on the ${inSentence(L("chainage"))} map`} className="space-y-3 border-b border-line pb-3">
            <p className="text-sm font-medium">
              {run.name} <span className="tabular font-normal text-muted">{run.from === run.to ? `at ${formatChainage(run.from)}` : formatChainageRange(run.from, run.to)}</span>
            </p>
            <ChainageRunLines run={run} pack={pack} pct={pct} />
          </div>
        ),
      )}
      <div className="flex items-center gap-4">
        <span className="w-24 shrink-0 text-sm text-muted">{L("chainage")}</span>
        <div className="relative h-5 flex-1">
          {ticks.map((t, i) => (
            <span key={i} className={cn("tabular absolute text-xs text-muted", t <= min ? "" : t >= max ? "-translate-x-full" : "-translate-x-1/2")} style={{ left: pct(t) }}>
              {formatChainage(Math.round(t))}
            </span>
          ))}
        </div>
      </div>
    </div>
  );
}

/** The lines of one run of chainage: a line per type over a range, and one for the types at a point. */
function ChainageRunLines({ run, pack, pct }: { run: ChainageRun<LocationRow>; pack: VerticalPack; pct: (metres: number) => string }) {
  const L = useLabels();
  const byType = (t: string) => run.rows.filter((r) => r.nodeType === t);
  const ranged = pack.nodeTypes.filter((t) => t.linear || t.chainage === "range").map((t) => t.key).filter((t) => byType(t).length);
  const pointTypes = pack.nodeTypes.filter((t) => t.chainage === "point").map((t) => t.key);
  const points = run.rows.filter((r) => r.fromChainage === r.toChainage);
  return (
    <>
      {ranged.map((t, ti) => (
        <div key={t} className="flex items-center gap-4">
          <span className="w-24 shrink-0 text-sm text-muted">{L(t, "many")}</span>
          <div className="relative h-9 flex-1 rounded-lg bg-slate-50">
            {byType(t).map((r) => (
              <div
                key={r.id}
                title={`${r.name} (${formatChainage(Number(r.fromChainage))} to ${formatChainage(Number(r.toChainage))})`}
                className={cn("absolute top-1 flex h-7 items-center justify-center overflow-hidden rounded-md border text-xs font-medium", ti === 0 ? "border-brand-200 bg-brand-100 text-brand-700" : "border-brand-200 bg-white text-ink")}
                style={{ left: pct(Number(r.fromChainage)), width: `calc(${pct(Number(r.toChainage))} - ${pct(Number(r.fromChainage))} - 2px)` }}
              >
                <span className="truncate px-2">{ti === 0 ? r.name : r.code}</span>
              </div>
            ))}
          </div>
        </div>
      ))}
      {points.length > 0 && (
        <div className="flex items-center gap-4">
          <span className="w-24 shrink-0 text-sm text-muted">{listOf(pointTypes.map((t) => L(t, "many")))}</span>
          <div className="relative h-7 flex-1">
            <div className="absolute top-3 h-px w-full bg-line" />
            {points.map((r) => (
              <div key={r.id} title={r.name} className="absolute top-1 size-5 -translate-x-1/2 rotate-45 rounded-sm border-2 border-white bg-warn shadow" style={{ left: pct(Number(r.fromChainage)) }} />
            ))}
          </div>
        </div>
      )}
    </>
  );
}

function LocationDialog({ dialog, rows, pack, projectId, onClose }: { dialog: Dialog; rows: LocationRow[]; pack: VerticalPack; projectId: string; onClose: () => void }) {
  const L = useLabels();
  const qc = useQueryClient();
  const toast = useToast();
  const done = async (msg: string) => {
    await qc.invalidateQueries({ queryKey: ["locations", projectId] });
    await qc.invalidateQueries({ queryKey: ["projects"] });
    toast("ok", msg);
    onClose();
  };
  const fail = (e: Error) => toast("error", e.message);

  const parentType = dialog.kind === "add" && dialog.parent ? pack.nodeTypes.find((t) => t.key === dialog.parent!.nodeType) : null;
  const allowed = dialog.kind === "add" ? (dialog.parent ? parentType?.children ?? [] : [pack.rootNodeType]) : [];
  const [nodeType, setNodeType] = useState(allowed[0] ?? "");
  const typeDef = pack.nodeTypes.find((t) => t.key === nodeType);
  const node = dialog.kind !== "add" ? dialog.node : null;
  const [name, setName] = useState(dialog.kind === "rename" ? dialog.node.name : "");
  const [from, setFrom] = useState(dialog.kind === "add" && dialog.parent?.fromChainage ? formatChainage(Number(dialog.parent.fromChainage)) : "");
  const [to, setTo] = useState(dialog.kind === "add" && dialog.parent?.toChainage ? formatChainage(Number(dialog.parent.toChainage)) : "");
  const [at, setAt] = useState("");
  const [times, setTimes] = useState("1");
  const [lengthKm, setLengthKm] = useState("4");
  const linearChild = node ? pack.nodeTypes.find((t) => t.key === node.nodeType)?.children.find((c) => pack.nodeTypes.find((t) => t.key === c)?.linear) : undefined;
  // Linear types need a range, a package may take one, a structure sits at one point (NodeTypeDef.chainage).
  const takes = typeDef?.linear ? "range" : pack.layers.length > 0 ? typeDef?.chainage : undefined;
  const chainage = inSentence(L("chainage"));
  // A node already split has children over a range; a second split would lay another set over them, so it is refused.
  const splitInto = dialog.kind === "split" ? rows.find((r) => r.parentId === dialog.node.id && r.fromChainage !== null && r.fromChainage !== r.toChainage)?.nodeType : undefined;

  const mutation = useMutation({
    mutationFn: async () => {
      if (dialog.kind === "add") {
        const body: Record<string, unknown> = { parentId: dialog.parent?.id ?? null, nodeType, name };
        if (takes === "range" && (typeDef?.linear || from.trim() || to.trim())) {
          body.fromChainage = parseChainage(from);
          body.toChainage = parseChainage(to);
        } else if (takes === "point" && at.trim()) {
          body.fromChainage = parseChainage(at);
          body.toChainage = parseChainage(at);
        }
        await api.post(`/projects/${projectId}/locations`, body);
        return `${L(nodeType)} added`;
      }
      if (dialog.kind === "rename") {
        await api.patch(`/projects/${projectId}/locations/${dialog.node.id}`, { name });
        return "Renamed";
      }
      if (dialog.kind === "duplicate") {
        await api.post(`/projects/${projectId}/locations/${dialog.node.id}/duplicate`, { times: Number(times) });
        return `${times} ${Number(times) === 1 ? "copy" : "copies"} created`;
      }
      if (dialog.kind === "split") {
        await api.post(`/projects/${projectId}/locations/${dialog.node.id}/split`, { childType: linearChild, lengthM: Number(lengthKm) * 1000 });
        return "Split done";
      }
      await api.del(`/projects/${projectId}/locations/${dialog.node.id}`);
      return "Deleted";
    },
    onSuccess: done,
    onError: fail,
  });

  const submit = (e: FormEvent) => {
    e.preventDefault();
    try {
      mutation.mutate();
    } catch (err) {
      toast("error", err instanceof Error ? err.message : "Invalid input");
    }
  };

  const title =
    dialog.kind === "add"
      ? dialog.parent
        ? `Add inside ${dialog.parent.name}`
        : `Add ${inSentence(L(pack.rootNodeType))}`
      : dialog.kind === "rename"
        ? `Rename ${dialog.node.name}`
        : dialog.kind === "duplicate"
          ? `Duplicate ${dialog.node.name}`
          : dialog.kind === "split"
            ? `Split ${dialog.node.name}`
            : `Delete ${dialog.node.name}?`;

  return (
    <Modal
      open
      onClose={onClose}
      title={title}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant={dialog.kind === "delete" ? "danger" : "primary"} loading={mutation.isPending} disabled={!!splitInto} onClick={submit}>
            {dialog.kind === "delete" ? "Delete" : dialog.kind === "add" ? "Add" : dialog.kind === "duplicate" ? "Create copies" : dialog.kind === "split" ? "Split" : "Save"}
          </Button>
        </>
      }
    >
      <form onSubmit={submit} className="space-y-4">
        {dialog.kind === "add" && (
          <>
            {allowed.length > 1 && (
              <Field label="Type">
                <Select value={nodeType} onChange={(e) => setNodeType(e.target.value)}>
                  {allowed.map((t) => (
                    <option key={t} value={t}>
                      {L(t)}
                    </option>
                  ))}
                </Select>
              </Field>
            )}
            <Field label="Name">
              <Input value={name} onChange={(e) => setName(e.target.value)} placeholder={`${L(nodeType)} 1`} autoFocus required />
            </Field>
            {takes === "range" && (
              <div className="grid grid-cols-2 gap-4">
                <Field label={`From ${chainage}`} hint={typeDef?.linear ? "For example 12+350" : "Optional, for example 0+000"}>
                  <Input value={from} onChange={(e) => setFrom(e.target.value)} required={typeDef?.linear} />
                </Field>
                <Field label={`To ${chainage}`} hint={typeDef?.linear ? undefined : "Optional, for example 12+000"}>
                  <Input value={to} onChange={(e) => setTo(e.target.value)} required={typeDef?.linear} />
                </Field>
              </div>
            )}
            {takes === "point" && (
              <Field label={`At ${chainage}`} hint={`Position of this ${inSentence(L(nodeType))}, for example 3+850`}>
                <Input value={at} onChange={(e) => setAt(e.target.value)} />
              </Field>
            )}
          </>
        )}
        {dialog.kind === "rename" && (
          <Field label="Name">
            <Input value={name} onChange={(e) => setName(e.target.value)} autoFocus required />
          </Field>
        )}
        {dialog.kind === "duplicate" && (
          <Field label="Number of copies" hint={`Copies ${dialog.node.name} with everything inside it. Names continue the numbering.`}>
            <Input type="number" min={1} max={100} value={times} onChange={(e) => setTimes(e.target.value)} autoFocus />
          </Field>
        )}
        {dialog.kind === "split" && splitInto && (
          <p className="text-[0.9375rem] text-muted">
            {dialog.node.name} already has {inSentence(L(splitInto, "many"))} over its {chainage}. Delete them first to split it again.
          </p>
        )}
        {dialog.kind === "split" && !splitInto && (
          <Field label={`Length of each ${inSentence(L(linearChild ?? "segment"))} (km)`} hint={`Creates ${inSentence(L(linearChild ?? "segment", "many"))} from ${formatChainage(Number(dialog.node.fromChainage))} to ${formatChainage(Number(dialog.node.toChainage))}`}>
            <Input type="number" min={0.1} step={0.1} value={lengthKm} onChange={(e) => setLengthKm(e.target.value)} autoFocus />
          </Field>
        )}
        {dialog.kind === "delete" && <p className="text-[0.9375rem] text-muted">This removes {dialog.node.name} and everything inside it. {L("location", "many")} with {L("boq")} quantities assigned cannot be deleted.</p>}
      </form>
    </Modal>
  );
}
