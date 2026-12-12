import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AllCommunityModule, type CellValueChangedEvent, type ColDef, type ICellRendererParams, ModuleRegistry, themeQuartz } from "ag-grid-community";
import { AgGridReact } from "ag-grid-react";
import { ChevronDown, ChevronRight, FileSpreadsheet, ListTree, Plus, Search, Send } from "lucide-react";
import { useCallback, useMemo, useState } from "react";
import { Page } from "@/components/Page";
import { useToast } from "@/components/overlay";
import { Badge, Button, Card, CardBody, CardHeader, EmptyState, ErrorNote, Input, PageLoading, StatTile } from "@/components/ui";
import { ApprovalHistory } from "@/features/approvals/ApprovalHistory";
import { useMe } from "@/features/auth/session";
import { useProject, useProjectId } from "@/features/project/useProject";
import { api } from "@/lib/api";
import { formatMoney, formatMoneyShort, formatQty } from "@/lib/format";
import { inSentence, useLabels } from "@/lib/labels";
import type { ApprovalRequestRow, BoqRow } from "@/lib/types";
import { AddItemModal } from "./AddItemModal";
import { AllocationDrawer } from "./AllocationDrawer";
import { BoqApprovalBanner, SubmitBoqModal } from "./BoqApproval";
import { ImportWizard } from "./ImportWizard";

ModuleRegistry.registerModules([AllCommunityModule]);

export const gridTheme = themeQuartz.withParams({
  accentColor: "#5b50e8",
  fontFamily: "inherit",
  fontSize: 13,
  headerFontSize: 12,
  headerFontWeight: 600,
  headerBackgroundColor: "#fafafc",
  headerTextColor: "#616a7a",
  borderColor: "#e6e8ee",
  rowBorder: { color: "#eef0f4" },
  wrapperBorderRadius: 12,
  rowHeight: 36,
  headerHeight: 36,
  selectedRowBackgroundColor: "#f1f0fe",
  rowHoverColor: "#fafaff",
  cellHorizontalPadding: 12,
});

const STATUS_TONE: Record<string, "neutral" | "ok" | "warn" | "bad" | "brand"> = {
  draft: "neutral",
  requested: "brand",
  confirmed: "ok",
  change_requested: "warn",
  cancellation_requested: "warn",
  cancelled: "bad",
};
const STATUS_LABEL: Record<string, string> = {
  draft: "Draft",
  requested: "Waiting for approval",
  confirmed: "Confirmed",
  change_requested: "Change requested",
  cancellation_requested: "Cancellation requested",
  cancelled: "Cancelled",
};

const numOrNull = (v: unknown) => (v === null || v === undefined || v === "" ? null : Number(v));

export function BoqPage() {
  const projectId = useProjectId();
  const project = useProject();
  const { data: me } = useMe();
  const L = useLabels();
  const qc = useQueryClient();
  const toast = useToast();
  const boq = useQuery({ queryKey: ["boq", projectId], queryFn: () => api.get<BoqRow[]>(`/projects/${projectId}/boq`) });
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const [search, setSearch] = useState("");
  const [selected, setSelected] = useState<BoqRow[]>([]);
  const [importOpen, setImportOpen] = useState(false);
  const [addOpen, setAddOpen] = useState<{ parent: BoqRow | null } | null>(null);
  const [allocItem, setAllocItem] = useState<BoqRow | null>(null);
  const canSeeCost = me?.role !== "site_engineer";
  const canEdit = me?.role !== "site_engineer";

  const refresh = useCallback(async () => {
    await qc.invalidateQueries({ queryKey: ["boq", projectId] });
    await qc.invalidateQueries({ queryKey: ["projects"] });
  }, [qc, projectId]);

  const update = useMutation({
    mutationFn: ({ id, patch }: { id: string; patch: Record<string, unknown> }) => api.patch(`/projects/${projectId}/boq/items/${id}`, patch),
    onSuccess: refresh,
    onError: async (e) => {
      toast("error", e.message);
      await refresh();
    },
  });
  const approvals = useQuery({ queryKey: ["approvals", projectId, "boq"], queryFn: () => api.get<ApprovalRequestRow[]>(`/projects/${projectId}/approvals?recordType=boq`) });
  const [submitOpen, setSubmitOpen] = useState(false);

  const rows = useMemo(() => boq.data ?? [], [boq.data]);
  const visible = useMemo(() => {
    if (search.trim()) {
      const q = search.toLowerCase();
      return rows.filter((r) => r.code.toLowerCase().includes(q) || r.name.toLowerCase().includes(q) || (r.description ?? "").toLowerCase().includes(q));
    }
    const hidden = new Set<string>();
    for (const r of rows) if (r.parentId && (collapsed.has(r.parentId) || hidden.has(r.parentId))) hidden.add(r.id);
    return rows.filter((r) => !hidden.has(r.id));
  }, [rows, collapsed, search]);

  const columns = useMemo<ColDef<BoqRow>[]>(() => {
    // Items waiting for approval keep their contract fields until the decision; the internal budget stays editable.
    const locked = (p: { data?: BoqRow }) => p.data?.status === "requested";
    const budgetEditable = (p: { data?: BoqRow }) => canEdit && !!p.data?.isLeaf;
    const leafEditable = (p: { data?: BoqRow }) => budgetEditable(p) && !locked(p);
    const cols: ColDef<BoqRow>[] = [
      {
        headerName: "Code",
        field: "code",
        pinned: "left",
        width: 150,
        cellRenderer: (p: ICellRendererParams<BoqRow>) => {
          const r = p.data!;
          const hasKids = !r.isLeaf;
          return (
            <span className="flex items-center gap-1" style={{ paddingLeft: r.depth * 14 }}>
              {hasKids ? (
                <button
                  className="rounded p-0.5 text-muted hover:bg-slate-200"
                  aria-label={collapsed.has(r.id) ? "Expand" : "Collapse"}
                  onClick={(e) => {
                    e.stopPropagation();
                    setCollapsed((s) => {
                      const n = new Set(s);
                      if (n.has(r.id)) n.delete(r.id);
                      else n.add(r.id);
                      return n;
                    });
                  }}
                >
                  {collapsed.has(r.id) ? <ChevronRight className="size-4" /> : <ChevronDown className="size-4" />}
                </button>
              ) : (
                <span className="w-5" />
              )}
              <span className={hasKids ? "font-semibold" : ""}>{r.code}</span>
            </span>
          );
        },
      },
      {
        headerName: "Description",
        field: "name",
        flex: 1,
        minWidth: 320,
        editable: (p) => canEdit && !locked(p),
        tooltipValueGetter: (p) => [p.data?.name, p.data?.description].filter(Boolean).join(" "),
        cellClass: (p) => (p.data?.isLeaf ? "" : "font-semibold"),
      },
      { headerName: "Unit", field: "unit", width: 80, editable: leafEditable },
      {
        headerName: "Quantity",
        field: "quantity",
        width: 120,
        type: "rightAligned",
        editable: leafEditable,
        valueFormatter: (p) => (p.data?.isLeaf ? formatQty(p.value) : ""),
        valueParser: (p) => numOrNull(p.newValue),
      },
    ];
    if (canSeeCost) {
      cols.push(
        { headerName: "Rate", field: "rate", width: 120, type: "rightAligned", editable: leafEditable, valueFormatter: (p) => (p.data?.isLeaf && p.value !== null ? formatMoney(p.value) : ""), valueParser: (p) => numOrNull(p.newValue) },
        { headerName: "Amount", field: "amount", width: 150, type: "rightAligned", valueFormatter: (p) => formatMoney(p.value), cellClass: (p) => (p.data?.isLeaf ? "" : "font-semibold") },
        {
          headerName: "Budget rate",
          field: "budgetRate",
          width: 120,
          type: "rightAligned",
          editable: budgetEditable,
          valueFormatter: (p) => (p.data?.isLeaf && p.value !== null ? formatMoney(p.value) : ""),
          valueParser: (p) => numOrNull(p.newValue),
          cellClassRules: { "text-bad": (p) => !!p.data && p.data.isLeaf && p.data.rate !== null && p.data.budgetRate !== null && Number(p.data.budgetRate) > Number(p.data.rate) },
        },
      );
    }
    cols.push(
      {
        headerName: `Assigned to ${inSentence(L("location", "many"))}`,
        colId: "assigned",
        width: 190,
        valueGetter: (p) => (p.data?.isLeaf && Number(p.data.quantity) > 0 ? (Number(p.data.allocatedQuantity) / Number(p.data.quantity)) * 100 : null),
        cellRenderer: (p: ICellRendererParams<BoqRow>) => {
          if (p.value === null || p.value === undefined) return null;
          const v = Math.min(100, Number(p.value));
          return (
            <button className="flex w-full items-center gap-2 text-left" onClick={() => setAllocItem(p.data!)} title="Assign to locations">
              <span className="h-2 flex-1 overflow-hidden rounded-full bg-brand-100">
                <span className="block h-full rounded-full bg-brand-600" style={{ width: `${v}%` }} />
              </span>
              <span className="tabular w-11 text-right text-[0.8125rem] text-brand-600 underline-offset-2 hover:underline">{v.toFixed(0)}%</span>
            </button>
          );
        },
      },
      {
        headerName: "Done",
        colId: "done",
        width: 90,
        type: "rightAligned",
        valueGetter: (p) => (p.data?.isLeaf && Number(p.data.quantity) > 0 ? (Number(p.data.doneQuantity) / Number(p.data.quantity)) * 100 : null),
        valueFormatter: (p) => (p.value === null || p.value === undefined ? "" : `${Number(p.value).toFixed(0)}%`),
      },
      {
        headerName: "Status",
        field: "status",
        width: 170,
        cellRenderer: (p: ICellRendererParams<BoqRow>) => <Badge tone={STATUS_TONE[p.value] ?? "neutral"}>{STATUS_LABEL[p.value] ?? p.value}</Badge>,
      },
    );
    return cols;
  }, [canEdit, canSeeCost, collapsed, L]);

  const onCellValueChanged = (e: CellValueChangedEvent<BoqRow>) => {
    const field = e.colDef.field as keyof BoqRow;
    if (e.oldValue === e.newValue) return;
    update.mutate({ id: e.data.id, patch: { [field]: e.newValue } });
  };

  if (boq.isLoading || project.isLoading) return <PageLoading />;
  if (boq.error) return <ErrorNote error={boq.error} />;

  const leaves = rows.filter((r) => r.isLeaf);
  const total = rows.filter((r) => !r.parentId).reduce((a, r) => a + Number(r.amount), 0);
  const confirmedValue = leaves.filter((r) => r.status === "confirmed").reduce((a, r) => a + Number(r.amount), 0);
  const allocatedValue = leaves.reduce((a, r) => a + Number(r.allocatedQuantity) * Number(r.rate ?? 0), 0);
  const drafts = leaves.filter((r) => r.status === "draft");
  const history = approvals.data ?? [];
  const pending = history.find((a) => a.status === "pending") ?? null;
  const unassigned = leaves.filter((r) => Number(r.quantity) > 0 && Number(r.allocatedQuantity) < Number(r.quantity) - 1e-6).length;

  return (
    <Page
      title={L("boq")}
      subtitle="Bill of quantities with sub-items. Click a cell to edit; totals of parent items are calculated."
      actions={
        canEdit && (
          <>
            {drafts.length > 0 && !pending && (
              <Button onClick={() => setSubmitOpen(true)}>
                <Send className="size-4" /> Submit for {inSentence(L("approval"))}
              </Button>
            )}
            <Button onClick={() => setAddOpen({ parent: null })}>
              <Plus className="size-4" /> Add item
            </Button>
            <Button variant="primary" onClick={() => setImportOpen(true)}>
              <FileSpreadsheet className="size-4" /> Import Excel
            </Button>
          </>
        )
      }
      wide
    >
      <div className="grid grid-cols-2 gap-5 xl:grid-cols-4">
        <StatTile tone="lavender" label={canSeeCost ? "BOQ value" : L("boq_item", "many")} value={canSeeCost ? formatMoneyShort(total) : leaves.length} sub={`${leaves.length} items, ${rows.length - leaves.length} groups`} />
        <StatTile tone="mint" label="Confirmed" value={total > 0 ? `${((confirmedValue / total) * 100).toFixed(0)}%` : "-"} sub="Share of value approved" />
        <StatTile tone="blue" label={`Assigned to ${inSentence(L("location", "many"))}`} value={total > 0 ? `${((allocatedValue / total) * 100).toFixed(0)}%` : "-"} sub="Share of value placed" />
        <StatTile tone="peach" label="Items still to assign" value={unassigned} sub="Quantity not fully placed" valueTone={unassigned > 0 ? "warn" : undefined} />
      </div>

      <BoqApprovalBanner latest={history[0] ?? null} draftCount={drafts.length} />

      <Card>
        <CardHeader
          title="Items"
          actions={
            <>
              <div className="relative">
                <Search className="pointer-events-none absolute left-3 top-3 size-4 text-muted" />
                <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search code or description" className="w-72 pl-9" />
              </div>
              <Button size="sm" variant="ghost" onClick={() => setCollapsed(collapsed.size ? new Set() : new Set(rows.filter((r) => !r.isLeaf).map((r) => r.id)))}>
                <ListTree className="size-4" /> {collapsed.size ? "Expand all" : "Collapse all"}
              </Button>
              {canEdit && selected.length > 0 && (
                <>
                  {selected.length === 1 && (
                    <Button size="sm" onClick={() => setAddOpen({ parent: selected[0]! })}>
                      <Plus className="size-4" /> Add sub-item
                    </Button>
                  )}
                </>
              )}
            </>
          }
        />
        <CardBody>
          {rows.length === 0 ? (
            <EmptyState
              icon={FileSpreadsheet}
              title="No BOQ yet"
              body="Import your BOQ from Excel. Any layout works: you match the columns once and see every problem before anything is saved."
              action={
                canEdit && (
                  <Button variant="primary" onClick={() => setImportOpen(true)}>
                    Import Excel
                  </Button>
                )
              }
            />
          ) : (
            <div style={{ height: "calc(100vh - 380px)", minHeight: 420 }}>
              <AgGridReact<BoqRow>
                theme={gridTheme}
                rowData={visible}
                columnDefs={columns}
                getRowId={(p) => p.data.id}
                rowSelection={canEdit ? { mode: "multiRow", checkboxes: true, headerCheckbox: true, enableClickSelection: false } : undefined}
                selectionColumnDef={{ pinned: "left", width: 48 }}
                onSelectionChanged={(e) => setSelected(e.api.getSelectedRows())}
                onCellValueChanged={onCellValueChanged}
                stopEditingWhenCellsLoseFocus
                // About ten columns: render them all, so the status of a row is always in the page.
                suppressColumnVirtualisation
                singleClickEdit={false}
                tooltipShowDelay={400}
                getRowClass={(p) => (p.data && !p.data.isLeaf ? "bg-slate-50/60" : "")}
              />
            </div>
          )}
        </CardBody>
      </Card>

      {rows.length > 0 && <ApprovalHistory requests={history} canSeeAmount={canSeeCost} />}

      {submitOpen && <SubmitBoqModal projectId={projectId} drafts={drafts} canSeeAmount={canSeeCost} onClose={() => setSubmitOpen(false)} />}
      {importOpen && <ImportWizard projectId={projectId} onClose={() => setImportOpen(false)} onDone={refresh} />}
      {addOpen && <AddItemModal projectId={projectId} parent={addOpen.parent} onClose={() => setAddOpen(null)} onDone={refresh} />}
      {allocItem && project.data && <AllocationDrawer project={project.data} item={rows.find((r) => r.id === allocItem.id) ?? allocItem} onClose={() => setAllocItem(null)} onChanged={refresh} />}
    </Page>
  );
}
