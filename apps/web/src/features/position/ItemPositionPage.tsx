import { useQuery } from "@tanstack/react-query";
import { formatChainage } from "@pmis/shared";
import type { ColDef, ColGroupDef, ICellRendererParams } from "ag-grid-community";
import { AgGridReact } from "ag-grid-react";
import { ChevronDown, ChevronRight, Search, Table2 } from "lucide-react";
import { useMemo, useState } from "react";
import { gridTheme } from "@/components/grid";
import { TruncatedCellText } from "@/components/grid-tooltip";
import { Page } from "@/components/Page";
import { Card, CardBody, CardHeader, EmptyState, ErrorNote, Input, PageLoading, Segmented } from "@/components/ui";
import { useAccess } from "@/features/auth/session";
import { DataGapBanner } from "@/features/gaps";
import { useProject, useProjectId } from "@/features/project/useProject";
import { aiVarianceText, aiVarianceTone } from "@/lib/ai-variance";
import { api } from "@/lib/api";
import { formatDate, formatMoneyShort, formatPercent, formatQty } from "@/lib/format";
import { inSentence, useLabels } from "@/lib/labels";
import type { ItemPosition, ItemPositionAllocation, ItemPositionItem } from "@/lib/types";

type Row =
  | ({ kind: "item"; key: string } & ItemPositionItem)
  | ({ kind: "allocation"; key: string; item: ItemPositionItem; where: string } & ItemPositionAllocation);


/**
 * Item position (domain model 13.3): scope, work and billing side by side per BOQ item, and per allocation below it.
 * Computed from records, never stored. Downstream money (ordered, vendor billed) joins with procurement.
 */
export function ItemPositionPage() {
  const projectId = useProjectId();
  const project = useProject();
  const settings = project.data?.settings;
  const L = useLabels();
  const canSeeCost = useAccess().sees("contract_money");
  const pos = useQuery({ queryKey: ["item-position", projectId], queryFn: () => api.get<ItemPosition>(`/projects/${projectId}/item-position`) });
  const [view, setView] = useState<"item" | "location">("item");
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const [search, setSearch] = useState("");

  const rows = useMemo<Row[]>(() => {
    if (!pos.data) return [];
    const where = (a: ItemPositionAllocation) =>
      [a.locationParent ? `${a.locationParent} · ${a.locationName}` : a.locationName, a.layer ? L(a.layer) : null, a.fromChainage !== null && a.toChainage !== null && a.toChainage > a.fromChainage ? `${formatChainage(a.fromChainage)} to ${formatChainage(a.toChainage)}` : null]
        .filter(Boolean)
        .join(" · ");
    const itemById = new Map(pos.data.items.map((i) => [i.id, i]));
    const allocsOf = new Map<string, ItemPositionAllocation[]>();
    for (const a of pos.data.allocations) allocsOf.set(a.boqItemId, [...(allocsOf.get(a.boqItemId) ?? []), a]);
    const q = search.trim().toLowerCase();
    const matches = (s: string) => !q || s.toLowerCase().includes(q);

    if (view === "location") {
      return pos.data.allocations
        .map((a) => ({ ...a, kind: "allocation" as const, key: a.id, item: itemById.get(a.boqItemId)!, where: where(a) }))
        .filter((r) => matches(`${r.where} ${r.item.code} ${r.item.name}`))
        .sort((x, y) => x.where.localeCompare(y.where, undefined, { numeric: true }) || x.item.code.localeCompare(y.item.code, undefined, { numeric: true }));
    }
    const out: Row[] = [];
    const hidden = new Set<string>();
    for (const i of pos.data.items) {
      if (i.parentId && (collapsed.has(i.parentId) || hidden.has(i.parentId))) {
        hidden.add(i.id);
        continue;
      }
      if (q && !matches(`${i.code} ${i.name}`)) continue;
      out.push({ ...i, kind: "item", key: i.id });
      if (i.isLeaf && expanded.has(i.id)) {
        for (const a of allocsOf.get(i.id) ?? []) out.push({ ...a, kind: "allocation", key: a.id, item: i, where: where(a) });
      }
    }
    return out;
  }, [pos.data, view, expanded, collapsed, search, L]);

  const columns = useMemo<(ColDef<Row> | ColGroupDef<Row>)[]>(() => {
    /** Quantity on top, percent below: keeps the work columns on screen next to scope. */
    const work = (getQty: (r: Row) => number | null, getPct: (r: Row) => number | null, tone?: string, base?: (r: Row) => number | null): Partial<ColDef<Row>> => ({
      type: "rightAligned",
      width: 112,
      valueGetter: (p) => (p.data ? getPct(p.data) : null),
      cellRenderer: (p: ICellRendererParams<Row>) => {
        const q = getQty(p.data!);
        const pc = getPct(p.data!);
        // One line: plain text, so it sits on the same baseline as the grid's own cells.
        if (q === null || pc === null) return <span className={tone}>{q === null ? (pc === null ? "" : formatPercent(pc)) : formatQty(q)}</span>;
        return (
          <span className={`flex h-full flex-col items-end justify-center leading-tight ${tone ?? ""}`}>
            <span className="tabular">{formatQty(q)}</span>
            <span className="tabular text-xs opacity-75">
              {formatPercent(pc)}
              {base && base(p.data!) !== null ? ` of ${formatQty(base(p.data!))}` : ""}
            </span>
          </span>
        );
      },
    });
    const qty = (get: (r: Row) => number | null): Partial<ColDef<Row>> => ({
      type: "rightAligned",
      width: 92,
      valueGetter: (p) => (p.data ? get(p.data) : null),
      valueFormatter: (p) => formatQty(p.value),
    });
    const first: ColDef<Row> =
      view === "item"
        ? {
            headerName: "Code",
            colId: "code",
            pinned: "left",
            width: 100,
            cellRenderer: (p: ICellRendererParams<Row>) => {
              const r = p.data!;
              if (r.kind === "allocation") return null;
              const toggle = r.isLeaf ? expanded : collapsed;
              const open = r.isLeaf ? expanded.has(r.id) : !collapsed.has(r.id);
              return (
                <span className="flex items-center gap-1" style={{ paddingLeft: r.depth * 14 }}>
                  <button
                    className="rounded p-0.5 text-muted hover:bg-slate-200"
                    aria-label={`${open ? "Hide" : "Show"} ${r.isLeaf ? inSentence(L("allocation", "many")) : inSentence(L("sub_item", "many"))} of ${r.code}`}
                    onClick={() => {
                      const set = r.isLeaf ? setExpanded : setCollapsed;
                      set(() => {
                        const n = new Set(toggle);
                        if (n.has(r.id)) n.delete(r.id);
                        else n.add(r.id);
                        return n;
                      });
                    }}
                  >
                    {open ? <ChevronDown className="size-4" /> : <ChevronRight className="size-4" />}
                  </button>
                  <span className={r.isLeaf ? "" : "font-semibold"}>{r.code}</span>
                </span>
              );
            },
          }
        : { headerName: L("location"), colId: "where", pinned: "left", width: 260, valueGetter: (p) => (p.data?.kind === "allocation" ? p.data.where : "") };
    return [
      first,
      {
        headerName: "Description",
        colId: "name",
        // Pinned with the code, so the row stays readable while the scope, work and billing columns scroll.
        pinned: "left",
        width: view === "item" ? 260 : 240,
        valueGetter: (p) => {
          const r = p.data!;
          if (r.kind === "item") return r.name;
          return view === "item" ? r.where : `${r.item.code} ${r.item.name}`;
        },
        cellRenderer: (p: ICellRendererParams<Row>) => {
          // In the item view the unit is on the item row; allocation rows below it share it.
          const unit = p.data?.kind === "item" ? p.data.unit : view === "location" ? p.data?.item.unit : null;
          // The full text as a tooltip only when the cell cuts it off.
          return (
            <TruncatedCellText params={p} tooltip={p.value ? String(p.value) : ""}>
              {p.value}
              {unit && <span className="ml-1.5 text-xs font-normal text-muted">{unit}</span>}
            </TruncatedCellText>
          );
        },
        cellClass: (p) => (p.data?.kind === "item" && !p.data.isLeaf ? "font-semibold" : p.data?.kind === "allocation" && view === "item" ? "text-muted" : ""),
      },
      {
        headerName: "Scope",
        children: [
          { headerName: "Original", colId: "original", ...qty((r) => (r.kind === "item" ? r.originalQuantity : null)), headerTooltip: "As confirmed; zero for non-tendered items" },
          {
            headerName: L("variation", "many"),
            colId: "varied",
            headerTooltip: `Approved ${inSentence(L("variation", "many"))}; pending ones below`,
            type: "rightAligned",
            width: 104,
            valueGetter: (p) => (p.data?.kind === "item" ? p.data.approvedVariationQuantity : null),
            cellRenderer: (p: ICellRendererParams<Row>) => {
              const r = p.data!;
              if (r.kind !== "item" || r.currentQuantity === null) return null;
              const signed = (v: number) => `${v > 0 ? "+" : ""}${formatQty(v)}`;
              const approved = r.approvedVariationQuantity ?? 0;
              const pending = r.pendingQuantity ?? 0;
              if (!pending) return <span className="tabular">{approved ? signed(approved) : "-"}</span>;
              return (
                <span className="flex h-full flex-col items-end justify-center leading-tight">
                  <span className="tabular">{approved ? signed(approved) : "-"}</span>
                  <span className="tabular text-xs text-warn">{signed(pending)} pending</span>
                </span>
              );
            },
          },
          { headerName: "Current", colId: "current", ...qty((r) => (r.kind === "item" ? r.currentQuantity : null)), headerTooltip: `Original plus approved ${inSentence(L("variation", "many"))}` },
          {
            headerName: "Allocated",
            colId: "allocated",
            type: "rightAligned",
            width: 150,
            headerTooltip: "Placed at locations; anything not placed shows below",
            valueGetter: (p) => (p.data ? (p.data.kind === "item" ? p.data.allocatedQuantity : p.data.quantity) : null),
            cellRenderer: (p: ICellRendererParams<Row>) => {
              const r = p.data!;
              const left = r.kind === "item" ? r.unallocatedQuantity : null;
              if (r.kind === "item" && r.aheadOfApproval) {
                return (
                  <span className="flex h-full flex-col items-end justify-center leading-tight" title={`Placed or reported beyond the approved quantity, on a ${inSentence(L("variation"))} not approved yet. Not billable until it is.`}>
                    <span className="tabular">{formatQty(p.value)}</span>
                    <span className="tabular text-xs font-medium text-bad">{formatQty(r.aheadQuantity)} ahead of approval</span>
                  </span>
                );
              }
              if (left === null || left <= 0.0001) return formatQty(p.value);
              return (
                <span className="flex h-full flex-col items-end justify-center leading-tight">
                  <span className="tabular">{formatQty(p.value)}</span>
                  <span className="tabular text-xs text-warn">{formatQty(left)} not placed</span>
                </span>
              );
            },
          },
        ],
      },
      {
        headerName: "Work",
        children: [
          { headerName: "Planned", colId: "planned", ...work((r) => r.plannedQuantity, (r) => r.plannedPercent) },
          { headerName: "Reported", colId: "reported", ...work((r) => r.reportedQuantity, (r) => r.reportedPercent, "font-medium") },
          { headerName: L("ai_estimate"), colId: "ai", headerTooltip: `${L("ai_estimate")} over the work the AI has looked at`, ...work((r) => r.aiQuantity, (r) => r.aiPercent, "text-ai", (r) => (r.kind === "item" ? r.aiCoveredQuantity : null)) },
          {
            headerName: `${L("site_team", "short")} vs AI`,
            headerTooltip: `Where reported progress stands against the ${inSentence(L("ai_estimate"))}, on the same work`,
            colId: "aiVariance",
            type: "rightAligned",
            width: 170,
            valueGetter: (p) => p.data?.aiVariance ?? null,
            valueFormatter: (p) => (p.value === null ? "" : aiVarianceText(p.value, L("site_team", "short"))),
            cellClassRules: {
              "text-warn font-medium": (p) => p.value !== null && !!settings && aiVarianceTone(p.value, settings) === "warn",
            },
            tooltipValueGetter: (p) => (p.data?.kind === "allocation" && p.data.aiCapturedAt ? `AI seen ${formatDate(p.data.aiCapturedAt)}, confidence ${p.data.aiConfidence?.toFixed(2)}` : ""),
          },
          {
            headerName: "Measured",
            colId: "measured",
            headerTooltip: `Approved ${inSentence(L("measurement_book"))} entries`,
            ...qty((r) => r.measuredQuantity),
            width: 104,
            cellClassRules: { "text-warn": (p) => (p.data?.measuredQuantity ?? 0) > (p.data?.reportedQuantity ?? 0) + 1e-6 },
            tooltipValueGetter: (p) => ((p.data?.measuredQuantity ?? 0) > (p.data?.reportedQuantity ?? 0) + 1e-6 ? "Measured more than reported" : ""),
          },
        ],
      },
      {
        headerName: "Billing",
        children: [
          { headerName: "Claimed", colId: "claimed", headerTooltip: `Claimed up to date on the latest ${inSentence(L("running_bill"))} sent to the ${inSentence(L("customer"))}`, ...qty((r) => r.claimedQuantity), width: 100 },
          {
            headerName: "Certified",
            colId: "certified",
            headerTooltip: `Certified up to date on the latest certified ${inSentence(L("running_bill"))}`,
            type: "rightAligned",
            width: 150,
            valueGetter: (p) => p.data?.certifiedQuantity ?? null,
            cellRenderer: (p: ICellRendererParams<Row>) => {
              const r = p.data!;
              if (r.certifiedQuantity === null) return null;
              if (!r.certifiedOverMeasured) return <span className="tabular">{formatQty(r.certifiedQuantity)}</span>;
              return (
                <span className="flex h-full flex-col items-end justify-center leading-tight" title="Certified more than is measured now: check the measurement book">
                  <span className="tabular">{formatQty(r.certifiedQuantity)}</span>
                  <span className="text-xs font-medium text-bad">Above measured</span>
                </span>
              );
            },
          },
          ...(canSeeCost
            ? [{ headerName: "Certified value", colId: "certifiedValue", type: "rightAligned", width: 128, valueGetter: (p) => p.data?.certifiedValue ?? null, valueFormatter: (p) => (p.value ? formatMoneyShort(p.value) : "-") } satisfies ColDef<Row>]
            : []),
        ],
      },
    ];
  }, [view, expanded, collapsed, L, settings, canSeeCost]);

  if (pos.isLoading || project.isLoading) return <PageLoading />;
  if (pos.error || project.error) return <ErrorNote error={pos.error ?? project.error} />;
  const data = pos.data!;

  return (
    <Page title={L("item_position")} subtitle={`Scope, work and billing per ${inSentence(L("boq_item"))} as of ${formatDate(data.asOf)}. Normally certified is no more than measured, and measured no more than reported.`} wide>
      <DataGapBanner area="position" />
      <Card>
        <CardHeader
          title={view === "item" ? `By ${inSentence(L("boq_item"))}` : `By ${inSentence(L("location"))}`}
          subtitle={
            view === "item"
              ? `Parent rows roll up by value. Open a leaf item to see its ${inSentence(L("allocation", "many"))}.${data.hasPlan ? "" : " No baseline yet, so nothing is planned."}`
              : `Every ${inSentence(L("allocation"))}, sorted by ${inSentence(L("location"))}.`
          }
          actions={
            <>
              <div className="relative w-64">
                <Search className="pointer-events-none absolute left-3 top-3 size-4 text-muted" />
                <Input aria-label="Search" placeholder="Search code, name or place" className="pl-9" value={search} onChange={(e) => setSearch(e.target.value)} />
              </div>
              <Segmented
                value={view}
                onChange={setView}
                options={[
                  { value: "item", label: `By ${inSentence(L("boq_item"))}` },
                  { value: "location", label: `By ${inSentence(L("location"))}` },
                ]}
              />
            </>
          }
        />
        <CardBody className="pt-3">
          {data.items.length === 0 ? (
            <EmptyState icon={Table2} title={`No ${inSentence(L("boq_item", "many"))} yet`} body={`Import the ${L("boq")} and assign items to ${inSentence(L("location", "many"))} to see their position.`} />
          ) : (
            <div style={{ height: "calc(100vh - 290px)", minHeight: 420 }}>
              <AgGridReact<Row>
                theme={gridTheme}
                rowData={rows}
                columnDefs={columns}
                getRowId={(p) => `${p.data.kind}:${p.data.key}`}
                rowHeight={44}
                getRowClass={(p) => (p.data?.kind === "allocation" && view === "item" ? "bg-slate-50/60" : undefined)}
                defaultColDef={{ resizable: true, sortable: view === "location", suppressMovable: true }}
                suppressColumnVirtualisation
                tooltipShowDelay={300}
                tooltipPosition="bottom-start"
              />
            </div>
          )}
        </CardBody>
      </Card>
    </Page>
  );
}
