import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { CellValueChangedEvent, ColDef, ICellRendererParams } from "ag-grid-community";
import { Ban, Download, FilePen, FileSpreadsheet, History, MessagesSquare, Plus, Send, Trash2, Upload } from "lucide-react";
import { useCallback, useMemo, useState } from "react";
import { FixFilterChip, useFixFilter } from "@/components/fix-filter";
import { type MenuItem, MenuButton } from "@/components/menu";
import { Page } from "@/components/Page";
import { useToast } from "@/components/overlay";
import { Badge, Button, Card, CardBody, CardHeader, EmptyState, ErrorNote, PageLoading, StatTile } from "@/components/ui";
import { ApprovalHistory } from "@/features/approvals/ApprovalHistory";
import { filterQuery } from "@/features/exports/ExportButton";
import { useAccess } from "@/features/auth/session";
import { RowCommentsButton } from "@/features/collaboration/CommentsButton";
import { useCommentCounts } from "@/features/collaboration/hooks";
import { DataGapBanner, GapBlockedHint, PartialMarker, useGapBlocked } from "@/features/gaps";
import { ImportWizard } from "@/features/imports/ImportWizard";
import { useProject, useProjectId } from "@/features/project/useProject";
import { api, ApiError, downloadFile } from "@/lib/api";
import { cn } from "@/lib/cn";
import { formatCount, formatMoney, formatMoneyShort, formatQty, formatRate } from "@/lib/format";
import { inSentence, useLabels } from "@/lib/labels";
import type { ApprovalRequestRow, BoqRow } from "@/lib/types";
import { emptyLine, type LineDraft, type LineLock, RaiseVariationModal } from "@/features/variations/variation-ui";
import { type BoqItemStatus, categoriesOf, decimal, ENTITY_DEFINITIONS, getPack, stagesFor, typedNumber } from "@pmis/shared";
import { BuildFromBoqOffer } from "@/features/schedule/BuildFromBoq";
import { AddItemModal } from "./AddItemModal";
import { draftDeletion } from "./boq-delete";
import { CategoryChangeModal, type CategoryChange, STAGED_CATEGORY_CHANGE } from "./CategoryChangeModal";
import { DeleteDraftItemsModal } from "./DeleteDraftItemsModal";
import { AllocationDrawer } from "./AllocationDrawer";
import { assignedState } from "./boq-assigned";
import { emptyCellHint, type FillField } from "./boq-cells";
import { BoqApprovalBanner, SubmitBoqModal } from "./BoqApproval";
import { BoqTreeGrid, DescriptionCell, TreeToolbar } from "./tree/BoqTreeGrid";
import { LEAF_MONEY_FIELDS, type LeafEdit, type LeafMoneyField, withLeafEdit } from "./tree/rollup";
import { type TreeFilter, useTreeRows } from "./tree/useTreeRows";

const STATUS_TONE: Record<BoqItemStatus, "neutral" | "ok" | "warn" | "bad" | "brand"> = {
  draft: "neutral",
  requested: "brand",
  confirmed: "ok",
  proposed: "warn",
  cancelled: "bad",
};
const STATUS_LABEL: Record<BoqItemStatus, string> = {
  draft: "Draft",
  requested: "Waiting for approval",
  confirmed: "Confirmed",
  proposed: "Proposed",
  cancelled: "Cancelled",
};
/** On the confirmed contract: description, unit, quantity and rate change only through a variation (ADR 0012). */
const ON_CONTRACT = new Set(["confirmed", "proposed", "cancelled"]);

/** A number typed in the grid as an exact decimal string (at most 6 decimals, the precision of the money math). */
const decimalText = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? decimal.norm(v.toFixed(6)) : null);
const isMoneyField = (field: string): field is LeafMoneyField => (LEAF_MONEY_FIELDS as readonly string[]).includes(field);
/** An empty cell's placeholder: muted, so it never reads as a value. */
const PLACEHOLDER_TEXT = "text-[0.8125rem] text-slate-400";
/** A cell a fix link asks for (`/boq?missing=rate`): a light violet wash, like the fix filter chip. */
const FIX_CELL = "boq-fix-cell";
/** What a BOQ row is found by in the search. */
const searchText = (r: BoqRow) => `${r.code} ${r.name} ${r.description ?? ""}`;

/** The comments column heading: the comments icon, named for screen readers. */
function CommentsHeader() {
  const L = useLabels();
  return (
    <span className="flex w-full justify-center text-muted">
      <MessagesSquare className="size-4" strokeWidth={1.75} aria-hidden />
      <span className="sr-only">{L("comment", "many")}</span>
    </span>
  );
}

/** Every row, parent or leaf, opens its comment thread here, with the count when it has comments. */
function CommentsCell({ data }: ICellRendererParams<BoqRow>) {
  const projectId = useProjectId();
  const counts = useCommentCounts(projectId, "boq_item");
  if (!data) return null;
  return (
    <span className="flex h-full items-center justify-center">
      <RowCommentsButton entityType="boq_item" entityId={data.id} name={`${data.code} ${data.name}`} count={counts.data?.[data.id] ?? 0} />
    </span>
  );
}

export function BoqPage() {
  const projectId = useProjectId();
  const project = useProject();
  const { can, sees } = useAccess();
  const L = useLabels();
  const qc = useQueryClient();
  const toast = useToast();
  const boq = useQuery({ queryKey: ["boq", projectId], queryFn: () => api.get<BoqRow[]>(`/projects/${projectId}/boq`) });
  const [search, setSearch] = useState("");
  // A data gap's fix link (/boq?missing=rate): only the items the gap counts, each under its parents.
  const fix = useFixFilter("/boq");
  const [selected, setSelected] = useState<BoqRow[]>([]);
  /** The import wizard open, for BOQ items or their allocations. */
  const [importing, setImporting] = useState<"boq_item" | "allocation" | null>(null);
  /** BOQ items were imported on this visit, so the schedule is offered while the project has none (ADR 0050). */
  const [offerSchedule, setOfferSchedule] = useState(false);
  const [addOpen, setAddOpen] = useState<{ parent: BoqRow | null } | null>(null);
  const [allocItem, setAllocItem] = useState<BoqRow | null>(null);
  /** A variation being raised: its first line and how much of it is fixed by where it was started. */
  const [raise, setRaise] = useState<{ line: LineDraft; lock: LineLock } | null>(null);
  /** A category change waiting for confirmation: the item has progress recorded by stage. */
  const [categoryChange, setCategoryChange] = useState<CategoryChange | null>(null);
  // The vertical pack's item categories; a pack without any (roads) shows no category column.
  const pack = project.data ? getPack(project.data.vertical) : null;
  const categories = useMemo(() => (pack ? categoriesOf(pack) : []), [pack]);
  /** The stages of items without a category, as people read them: "Started / Completed". */
  const defaultStages = pack ? stagesFor(pack, null).map((st) => L(st.key)).join(" / ") : "";
  // Field visibility (ADR 0019): columns and tiles the role does not see are left out, not shown empty.
  const seesContract = sees("contract_money");
  const seesCost = sees("cost");
  const canEdit = can("boq", "edit");
  const canCreate = can("boq", "create");
  const canRaise = can("variations", "create");
  const canDelete = can("boq", "delete");
  const [deleting, setDeleting] = useState(false);
  const exportBoq = useMutation({
    // With the search and fix-link filter of the grid, so the file holds the rows on screen (ADR 0021).
    mutationFn: () => downloadFile(`/projects/${projectId}/boq/export${filterQuery({ search, gap: fix.rule })}`, "boq.xlsx"),
    onError: (e) => toast("error", e.message),
  });

  const refresh = useCallback(async () => {
    await qc.invalidateQueries({ queryKey: ["boq", projectId] });
    await qc.invalidateQueries({ queryKey: ["projects"] });
  }, [qc, projectId]);

  const update = useMutation({
    mutationFn: ({ id, patch }: { id: string; patch: Record<string, unknown> }) => api.patch(`/projects/${projectId}/boq/items/${id}`, patch),
    onSuccess: refresh,
    onError: async (e, { id, patch }) => {
      // Progress recorded by stage: the change waits for the person to confirm it, the grid shows the saved value.
      const body = e instanceof ApiError ? (e.body as { code?: string } | undefined) : undefined;
      if (body?.code === STAGED_CATEGORY_CHANGE && "category" in patch) setCategoryChange({ id, category: (patch.category as string | null) ?? null, message: e.message });
      else toast("error", e.message);
      await refresh();
    },
  });
  const approvals = useQuery({ queryKey: ["approvals", projectId, "boq"], queryFn: () => api.get<ApprovalRequestRow[]>(`/projects/${projectId}/approvals?recordType=boq`) });
  const [submitOpen, setSubmitOpen] = useState(false);
  const submitBlock = useGapBlocked("boq_submit");

  const rows = useMemo(() => boq.data ?? [], [boq.data]);
  const filter = useMemo<TreeFilter<BoqRow> | null>(() => {
    const rule = fix.rule;
    return rule ? { key: rule, match: (r) => r.gaps.includes(rule) } : null;
  }, [fix.rule]);
  const tree = useTreeRows(rows, search, searchText, filter);
  const fixRule = fix.rule;

  // Text that is not a number keeps the old value: sent as NaN it would reach the API as null and erase the saved one.
  const parseNumber = useCallback(
    (p: { newValue: unknown; oldValue: unknown }) => {
      const text = String(p.newValue ?? "").trim();
      if (!text) return null;
      const n = typedNumber(text);
      if (!Number.isNaN(n)) return n;
      toast("error", `"${text}" is not a number. Type it like 1500 or 1,00,000.50`);
      return p.oldValue as number;
    },
    [toast],
  );

  const columns = useMemo<ColDef<BoqRow>[]>(() => {
    // Items waiting for approval keep their contract fields until the decision; the internal budget stays editable.
    const locked = (p: { data?: BoqRow }) => p.data?.status === "requested" || ON_CONTRACT.has(p.data?.status ?? "");
    // Quantity and rate of a confirmed item open "raise variation" instead of saving.
    const viaVariation = (p: { data?: BoqRow }) => canRaise && !!p.data?.isLeaf && p.data.status === "confirmed";
    const budgetEditable = (p: { data?: BoqRow }) => canEdit && !!p.data?.isLeaf;
    const leafEditable = (p: { data?: BoqRow }) => budgetEditable(p) && !locked(p);
    const quantityEditable = (p: { data?: BoqRow }) => leafEditable(p) || viaVariation(p);
    const rateEditable = (p: { data?: BoqRow }) => leafEditable(p) || viaVariation(p);
    // Empty unit, quantity and rate cells say what to type, and a fix link marks the cells it asks for (boq-cells.ts).
    const fillable = (field: FillField, editable: (p: { data?: BoqRow }) => boolean): Pick<ColDef<BoqRow>, "cellRenderer" | "cellClassRules"> => {
      const hint = (p: { data?: BoqRow }) => (p.data ? emptyCellHint(field, p.data, { editable: editable(p), fixRule, L }) : null);
      return {
        cellRenderer: (p: ICellRendererParams<BoqRow>) => {
          const placeholder = hint(p)?.placeholder;
          return placeholder ? <span className={PLACEHOLDER_TEXT}>{placeholder}</span> : (p.valueFormatted ?? p.value ?? "");
        },
        cellClassRules: { [FIX_CELL]: (p) => !!hint(p)?.highlight },
      };
    };
    const cols: ColDef<BoqRow>[] = [
      {
        headerName: "Description",
        field: "name",
        flex: 1,
        // Narrow enough that code, description, unit, quantity, rate and amount fit a 1366 px laptop screen
        // (e2e/boq-tree.spec.ts); a long description is cut with its full text in the tooltip.
        minWidth: 180,
        editable: (p) => canEdit && !locked(p),
        cellRenderer: DescriptionCell,
        cellClass: (p) => (p.data?.isLeaf ? "" : "font-semibold"),
      },
      ...(categories.length
        ? [
            {
              headerName: L("category"),
              field: "category",
              width: 112,
              // Not a contract field: it changes on confirmed items too. On a parent it is what new sub-items start with.
              editable: () => canEdit,
              cellEditor: "agSelectCellEditor",
              cellEditorParams: { values: ["", ...categories] },
              refData: { "": "None", ...Object.fromEntries(categories.map((k) => [k, L(k)])) },
              tooltipValueGetter: (p) =>
                p.data && !p.data.isLeaf ? `New ${inSentence(L("sub_item", "many"))} start with this ${inSentence(L("category"))}` : p.data && !p.data.category ? `No ${inSentence(L("category"))}: progress uses ${defaultStages}` : "",
              cellClass: (p) => (p.data?.isLeaf ? "" : "text-muted"),
            } satisfies ColDef<BoqRow>,
          ]
        : []),
      { headerName: L("measure_unit"), field: "unit", width: 72, editable: leafEditable, ...fillable("unit", leafEditable) },
      {
        headerName: "Quantity",
        field: "quantity",
        width: 100,
        type: "rightAligned",
        editable: quantityEditable,
        ...fillable("quantity", quantityEditable),
        valueFormatter: (p) => (p.data?.isLeaf ? formatQty(p.value) : ""),
        valueParser: parseNumber,
        tooltipValueGetter: (p) =>
          p.data?.originalQuantity && Number(p.data.originalQuantity) !== Number(p.data.quantity) ? `Original ${formatQty(p.data.originalQuantity)}; changed by approved ${inSentence(L("variation", "many"))}` : "",
        cellClassRules: {
          ...fillable("quantity", quantityEditable).cellClassRules,
          "text-brand-700 font-medium": (p) => !!p.data?.originalQuantity && Number(p.data.originalQuantity) !== Number(p.data.quantity),
        },
      },
    ];
    if (seesContract) {
      cols.push(
        {
          headerName: "Rate",
          field: "rate",
          width: 112,
          type: "rightAligned",
          editable: rateEditable,
          ...fillable("rate", rateEditable),
          valueFormatter: (p) => (p.data?.isLeaf && p.value !== null ? formatRate(p.value) : ""),
          valueParser: parseNumber,
        },
        // A cellClass replaces the class the rightAligned type gives, so it is named again here.
        { headerName: "Amount", field: "amount", width: 140, type: "rightAligned", valueFormatter: (p) => formatMoney(p.value), cellClass: (p) => (p.data?.isLeaf ? "ag-right-aligned-cell" : "ag-right-aligned-cell font-semibold") },
      );
    }
    if (seesCost) {
      cols.push(
        {
          headerName: "Budget rate",
          field: "budgetRate",
          width: 110,
          type: "rightAligned",
          editable: budgetEditable,
          valueFormatter: (p) => (p.data?.isLeaf && p.value !== null ? formatRate(p.value) : ""),
          valueParser: parseNumber,
          cellClassRules: { "text-bad": (p) => !!p.data && p.data.isLeaf && p.data.rate !== null && p.data.budgetRate !== null && Number(p.data.budgetRate) > Number(p.data.rate) },
        },
      );
    }
    cols.push(
      {
        headerName: `Assigned to ${inSentence(L("location", "many"))}`,
        colId: "assigned",
        width: 160,
        valueGetter: (p) => {
          const state = p.data ? assignedState(p.data) : null;
          return state?.kind === "share" ? state.percent : null;
        },
        cellRenderer: (p: ICellRendererParams<BoqRow>) => {
          const state = p.data ? assignedState(p.data) : null;
          if (!state) return null;
          if (state.kind === "needs_quantity") {
            // An allocation places part of the quantity (ADR 0026): say what comes first, and open the quantity to fill it.
            const why = `Assigning to ${inSentence(L("location", "many"))} places part of the quantity. Add the quantity first.`;
            if (!quantityEditable(p)) return <span className={PLACEHOLDER_TEXT} title={why}>No quantity yet</span>;
            return (
              <button
                className={cn(PLACEHOLDER_TEXT, "text-left underline-offset-2 transition-colors hover:text-brand-600 hover:underline")}
                title={why}
                onClick={() => {
                  if (p.node.rowIndex === null) return;
                  p.api.setFocusedCell(p.node.rowIndex, "quantity");
                  p.api.startEditingCell({ rowIndex: p.node.rowIndex, colKey: "quantity" });
                }}
              >
                Add a quantity first
              </button>
            );
          }
          const v = state.percent;
          return (
            <button className="flex w-full items-center gap-2 text-left" onClick={() => setAllocItem(p.data!)} title={canCreate ? `Assign to ${inSentence(L("location", "many"))}` : "See where it is assigned"}>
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
        width: 80,
        type: "rightAligned",
        valueGetter: (p) => (p.data?.isLeaf && Number(p.data.quantity) > 0 ? (Number(p.data.doneQuantity) / Number(p.data.quantity)) * 100 : null),
        valueFormatter: (p) => (p.value === null || p.value === undefined ? "" : `${Number(p.value).toFixed(0)}%`),
      },
      {
        headerName: "Status",
        field: "status",
        // Wide enough for "Proposed", "NT" and a pending change such as "+450" side by side.
        width: 180,
        cellRenderer: (p: ICellRendererParams<BoqRow>) => {
          const r = p.data!;
          const pending = Number(r.pendingQuantity);
          return (
            <span className="flex items-center gap-1.5" title={pending ? `${pending > 0 ? "+" : ""}${formatQty(pending)} waiting on a ${inSentence(L("variation"))}` : undefined}>
              <Badge tone={STATUS_TONE[p.value as BoqItemStatus] ?? "neutral"}>{STATUS_LABEL[p.value as BoqItemStatus] ?? p.value}</Badge>
              {r.nonTendered && <Badge tone="brand">NT</Badge>}
              {pending !== 0 && <span className="tabular text-[0.75rem] text-warn">{pending > 0 ? "+" : ""}{formatQty(pending)}</span>}
            </span>
          );
        },
      },
      {
        headerName: "",
        headerTooltip: L("comment", "many"),
        headerComponent: CommentsHeader,
        colId: "comments",
        pinned: "right",
        width: 56,
        resizable: false,
        sortable: false,
        cellRenderer: CommentsCell,
      },
    );
    return cols;
  }, [canEdit, canCreate, canRaise, seesContract, seesCost, categories, defaultStages, L, fixRule, parseNumber]);

  const onCellValueChanged = (e: CellValueChangedEvent<BoqRow>) => {
    const field = e.colDef.field as keyof BoqRow;
    if (e.oldValue === e.newValue || e.source === "revert") return;
    if (field === "category") {
      // "None" in the editor is an empty string; no category is null.
      const category = (e.newValue as string | null) || null;
      if (category === ((e.oldValue as string | null) || null)) return;
      update.mutate({ id: e.data.id, patch: { category } });
      return;
    }
    if (e.data.status === "confirmed" && (field === "quantity" || field === "rate")) {
      // Never saved: the grid goes back to the confirmed value and the change becomes a variation line.
      e.node.setDataValue(field, e.oldValue, "revert");
      if (e.newValue === null) return;
      setRaise({ line: field === "quantity" ? emptyLine("quantity", { boqItemId: e.data.id, quantity: String(e.newValue) }) : emptyLine("rate", { boqItemId: e.data.id, rate: String(e.newValue) }), lock: "line" });
      return;
    }
    // Totals up the tree change at once; the saved BOQ that comes back confirms them.
    if (isMoneyField(field)) {
      const edit: LeafEdit = { [field]: decimalText(e.newValue) };
      qc.setQueryData<BoqRow[]>(["boq", projectId], (old) => (old ? withLeafEdit(old, e.data.id, edit) : old));
    }
    update.mutate({ id: e.data.id, patch: { [field]: e.newValue } });
  };

  if (boq.isLoading || project.isLoading) return <PageLoading />;
  if (boq.error) return <ErrorNote error={boq.error} />;

  const leaves = rows.filter((r) => r.isLeaf);
  const total = rows.filter((r) => !r.parentId).reduce((a, r) => a + Number(r.amount), 0);
  const confirmedValue = leaves.filter((r) => r.status === "confirmed").reduce((a, r) => a + Number(r.amount), 0);
  const allocatedValue = leaves.reduce((a, r) => a + Number(r.allocatedQuantity) * Number(r.rate ?? 0), 0);
  const drafts = leaves.filter((r) => r.status === "draft");
  // Once anything is confirmed, items are added and cancelled only through variations.
  const contractConfirmed = rows.some((r) => ON_CONTRACT.has(r.status));
  const one = selected.length === 1 ? selected[0]! : null;
  const history = approvals.data ?? [];
  const pending = history.find((a) => a.status === "pending") ?? null;
  const unassigned = leaves.filter((r) => Number(r.quantity) > 0 && Number(r.allocatedQuantity) < Number(r.quantity) - 1e-6).length;
  // Without contract money the shares are of items, not of value.
  const priced = leaves.filter((r) => Number(r.quantity) > 0);
  const share = (n: number, of: number) => (of > 0 ? `${((n / of) * 100).toFixed(0)}%` : "-");
  const confirmedShare = seesContract ? share(confirmedValue, total) : share(leaves.filter((r) => r.status === "confirmed").length, leaves.length);
  const assignedShare = seesContract ? share(allocatedValue, total) : share(priced.length - unassigned, priced.length);
  const selectable = canEdit || canCreate || canRaise || canDelete;
  // Draft items, never submitted, may be deleted with their sub-items (domain model 10.2).
  const deletion = draftDeletion(rows, selected.map((r) => r.id));
  const deletionBlock = !deletion.blocked
    ? null
    : deletion.blocked.reason === "not_draft"
      ? `${deletion.blocked.code} is not a draft. Items on the contract are cancelled through a ${inSentence(L("variation"))}, not deleted.`
      : `${deletion.blocked.code} has quantities assigned to ${inSentence(L("location", "many"))}. Remove those first, with any progress on them.`;
  // Imports, export and the import log in one menu, so the header keeps room for the title (backlog F3 follow-up).
  const canImportAllocations = can(ENTITY_DEFINITIONS.allocation.module, "create");
  const excelItems = ([
    canCreate && { label: `Import ${inSentence(L("boq_item", "many"))}`, icon: FileSpreadsheet, onSelect: () => setImporting("boq_item") },
    canImportAllocations && rows.length > 0 && { label: `Import ${inSentence(L("allocation", "many"))}`, icon: Upload, onSelect: () => setImporting("allocation") },
    can("boq", "export") && rows.length > 0 && { label: "Export Excel", icon: Download, onSelect: () => exportBoq.mutate() },
    (canCreate || canImportAllocations) && { label: "Import log", icon: History, to: "/projects/$projectId/imports", params: { projectId }, divided: true },
  ] as (MenuItem | false)[]).filter((i): i is MenuItem => !!i);

  return (
    <Page
      title={L("boq")}
      subtitle={`${L("boq_item", "many")} with ${inSentence(L("sub_item", "many"))}. ${canEdit ? "Click a cell to edit; totals" : "Totals"} of parent items are calculated.`}
      actions={
        <>
          {canEdit && drafts.length > 0 && !pending && (
            <GapBlockedHint reason={submitBlock.reason}>
              <Button onClick={() => setSubmitOpen(true)} disabled={submitBlock.blocked}>
                <Send className="size-4" /> Submit for {inSentence(L("approval"))}
              </Button>
            </GapBlockedHint>
          )}
          {contractConfirmed
            ? canRaise && (
                <Button onClick={() => setRaise({ line: emptyLine("new_item"), lock: "none" })}>
                  <Plus className="size-4" /> Add item
                </Button>
              )
            : canCreate && (
                <Button onClick={() => setAddOpen({ parent: null })}>
                  <Plus className="size-4" /> Add item
                </Button>
              )}
          {excelItems.length > 0 && <MenuButton label="Excel" icon={FileSpreadsheet} items={excelItems} busy={exportBoq.isPending} />}
        </>
      }
      wide
    >
      <DataGapBanner area="boq" />
      {offerSchedule && <BuildFromBoqOffer projectId={projectId} onClose={() => setOfferSchedule(false)} />}
      <div className="grid grid-cols-2 gap-5 xl:grid-cols-4">
        <StatTile tone="lavender" label={seesContract ? `${L("boq")} value` : L("boq_item", "many")} value={seesContract ? <>{formatMoneyShort(total)}<PartialMarker area="boq" /></> : formatCount(leaves.length)} sub={`${formatCount(leaves.length)} ${inSentence(L("boq_item", "many"))}, ${formatCount(rows.length - leaves.length)} groups`} />
        <StatTile tone="mint" label="Confirmed" value={confirmedShare} sub={seesContract ? "Share of value approved" : "Share of items approved"} />
        <StatTile tone="blue" label={`Assigned to ${inSentence(L("location", "many"))}`} value={assignedShare} sub={seesContract ? "Share of value placed" : "Share of items fully placed"} />
        <StatTile tone="peach" label="Items still to assign" value={formatCount(unassigned)} sub="Quantity not fully placed" valueTone={unassigned > 0 ? "warn" : undefined} />
      </div>

      <BoqApprovalBanner latest={history[0] ?? null} draftCount={drafts.length} />

      <Card>
        <CardHeader
          title="Items"
          actions={
            <>
              <TreeToolbar tree={tree} search={search} onSearch={setSearch} total={rows.length} />
              {selected.length > 0 && (
                <>
                  {one && !contractConfirmed && canCreate && (
                    <Button size="sm" onClick={() => setAddOpen({ parent: one })}>
                      <Plus className="size-4" /> Add {inSentence(L("sub_item"))}
                    </Button>
                  )}
                  {one && contractConfirmed && !one.isLeaf && canRaise && (
                    <Button size="sm" onClick={() => setRaise({ line: emptyLine("new_item", { parentItemId: one.id }), lock: "none" })}>
                      <Plus className="size-4" /> Add item here
                    </Button>
                  )}
                  {canDelete && selected.every((r) => r.status === "draft") && (
                    <GapBlockedHint reason={deletionBlock}>
                      <Button size="sm" disabled={!!deletionBlock} onClick={() => setDeleting(true)}>
                        <Trash2 className="size-4" /> Delete
                      </Button>
                    </GapBlockedHint>
                  )}
                  {one?.isLeaf && one.status === "confirmed" && canRaise && (
                    <>
                      <Button size="sm" onClick={() => setRaise({ line: emptyLine("quantity", { boqItemId: one.id }), lock: "item" })}>
                        <FilePen className="size-4" /> Raise {inSentence(L("variation"))}
                      </Button>
                      <Button size="sm" onClick={() => setRaise({ line: emptyLine("cancel", { boqItemId: one.id }), lock: "line" })}>
                        <Ban className="size-4" /> Cancel item
                      </Button>
                    </>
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
              title={`No ${inSentence(L("boq"))} yet`}
              body={`Import your ${inSentence(L("boq"))} from Excel, a PDF or a photo. Any layout works: you match the columns once and see every problem before anything is saved.`}
              action={
                canCreate && (
                  <Button variant="primary" onClick={() => setImporting("boq_item")}>
                    Import Excel
                  </Button>
                )
              }
            />
          ) : (
            <>
              {fix.rule && (
                <div className="mb-4 flex items-center">
                  <FixFilterChip rule={fix.rule} count={rows.filter((r) => r.gaps.includes(fix.rule!)).length} onClear={fix.clear} />
                </div>
              )}
              <div style={{ height: fix.rule ? "calc(100vh - 428px)" : "calc(100vh - 380px)", minHeight: 420 }}>
                <BoqTreeGrid
                  tree={tree}
                  columns={columns}
                  selectable={selectable}
                  onSelectionChanged={setSelected}
                  onCellValueChanged={onCellValueChanged}
                  noRowsText={fix.rule && !tree.query ? "Nothing left to fix here" : undefined}
                />
              </div>
            </>
          )}
        </CardBody>
      </Card>

      {rows.length > 0 && <ApprovalHistory requests={history} canSeeAmount={seesContract} />}

      {submitOpen && <SubmitBoqModal projectId={projectId} drafts={drafts} canSeeAmount={seesContract} onClose={() => setSubmitOpen(false)} />}
      {importing && <ImportWizard entity={importing} projectId={projectId} onClose={() => setImporting(null)} onDone={async () => {
        await refresh();
        if (importing === "boq_item") setOfferSchedule(true);
      }} />}
      {addOpen && <AddItemModal projectId={projectId} parent={addOpen.parent} categories={categories} onClose={() => setAddOpen(null)} onDone={refresh} />}
      {deleting && (
        <DeleteDraftItemsModal
          projectId={projectId}
          roots={deletion.roots}
          count={deletion.count}
          onClose={() => setDeleting(false)}
          onDone={async () => {
            setSelected([]);
            await refresh();
          }}
        />
      )}
      {categoryChange && <CategoryChangeModal projectId={projectId} change={categoryChange} item={rows.find((r) => r.id === categoryChange.id) ?? null} onClose={() => setCategoryChange(null)} onDone={refresh} />}
      {raise && <RaiseVariationModal projectId={projectId} items={rows} initial={raise.line} lock={raise.lock} onClose={() => setRaise(null)} />}
      {allocItem && project.data && <AllocationDrawer project={project.data} item={rows.find((r) => r.id === allocItem.id) ?? allocItem} onClose={() => setAllocItem(null)} onChanged={refresh} />}
    </Page>
  );
}
