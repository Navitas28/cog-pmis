import { useMutation, useQuery } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { AlertTriangle, CheckCircle2, FileSpreadsheet, Info, MapPinned, UploadCloud, XCircle } from "lucide-react";
import { useMemo, useRef, useState } from "react";
import { Modal, useToast } from "@/components/overlay";
import { Badge, Button, Field, Segmented, Select, StatTile } from "@/components/ui";
import { api } from "@/lib/api";
import { cn } from "@/lib/cn";
import { formatMoney, formatMoneyShort, formatQty } from "@/lib/format";
import { inSentence, useLabels } from "@/lib/labels";
import type { LocationRow } from "@/lib/types";

type BoqField = "code" | "name" | "unit" | "quantity" | "rate" | "amount" | "category" | "budgetRate";
const FIELDS: { key: BoqField; label: string; required?: boolean; hint: string }[] = [
  { key: "code", label: "Item code", required: true, hint: "1, 1.1, 1.1.a or A1. Sets the sub-item structure." },
  { key: "name", label: "Description", required: true, hint: "Item name or description" },
  { key: "unit", label: "Unit", hint: "Cum, Sqm, MT and similar are normalised" },
  { key: "quantity", label: "Quantity", hint: "Required for items without sub-items" },
  { key: "rate", label: "Rate", hint: "Customer rate per unit" },
  { key: "amount", label: "Amount", hint: "Only used to check quantity x rate" },
  { key: "category", label: "Category", hint: "Optional" },
  { key: "budgetRate", label: "Budget rate", hint: "Optional internal cost rate" },
];

interface Analysis {
  sheets: string[];
  sheet: string;
  headerRow: number;
  headerDetected: boolean;
  looksLikeBoq: boolean;
  locationColumns: { index: number; header: string; suggestedLocationId: string | null }[];
  columns: { index: number; header: string | null }[];
  mapping: Partial<Record<BoqField, number>>;
  sampleRows: (string | number | null)[][];
}
interface PreviewItem {
  rowNumber: number;
  code: string;
  parentCode: string | null;
  name: string;
  unit: string | null;
  quantity: number | null;
  rate: number | null;
  isLeaf: boolean;
  issues: { level: "error" | "warning"; message: string }[];
}
interface Preview {
  items: PreviewItem[];
  skippedRows: { rowNumber: number; reason: string }[];
  errorCount: number;
  warningCount: number;
  /** Null when the role does not see contract money (ADR 0019). */
  totalAmount: number | null;
  newCount: number;
  updateCount: number;
  existingNotInFile: number;
  allocationCount: number;
  /** The BOQ is confirmed: importing creates a draft variation instead of changing items. */
  confirmed: boolean;
  changedCount: number;
}
interface CommitResult {
  mode: "merge" | "replace" | "variation";
  created: number;
  updated: number;
  removed: number;
  allocationsCreated: number;
  allocationsSkipped: string[];
  skipped: string[];
  variation: { id: string; code: string; lineCount: number } | null;
  revision: { number: number };
}

const colLetter = (i: number) => {
  let s = "";
  let n = i + 1;
  while (n > 0) {
    const m = (n - 1) % 26;
    s = String.fromCharCode(65 + m) + s;
    n = Math.floor((n - 1) / 26);
  }
  return s;
};

export function ImportWizard({ projectId, onClose, onDone }: { projectId: string; onClose: () => void; onDone: () => Promise<void> }) {
  const toast = useToast();
  const [step, setStep] = useState<"upload" | "map" | "preview">("upload");
  const [file, setFile] = useState<File | null>(null);
  const [analysis, setAnalysis] = useState<Analysis | null>(null);
  const [mapping, setMapping] = useState<Partial<Record<BoqField, number>>>({});
  const [headerRow, setHeaderRow] = useState(0);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [filter, setFilter] = useState<"all" | "issues">("issues");
  const [dragOver, setDragOver] = useState(false);
  const [locationColumns, setLocationColumns] = useState<Record<string, string>>({});
  const [mode, setMode] = useState<"merge" | "replace">("merge");
  const L = useLabels();
  const navigate = useNavigate();
  const locations = useQuery({ queryKey: ["locations", projectId], queryFn: () => api.get<LocationRow[]>(`/projects/${projectId}/locations`) });
  const input = useRef<HTMLInputElement>(null);

  const form = (extra: Record<string, string> = {}) => {
    const fd = new FormData();
    fd.append("file", file!);
    for (const [k, v] of Object.entries(extra)) fd.append(k, v);
    return fd;
  };
  const importFields = () => ({
    headerRow: String(headerRow),
    mapping: JSON.stringify(mapping),
    sheet: analysis!.sheet,
    locationColumns: JSON.stringify(Object.fromEntries(Object.entries(locationColumns).filter(([, v]) => v))),
  });

  const analyse = useMutation({
    mutationFn: ({ f, sheet }: { f: File; sheet?: string }) => {
      const fd = new FormData();
      fd.append("file", f);
      if (sheet) fd.append("sheet", sheet);
      return api.post<Analysis>(`/projects/${projectId}/boq/import/analyse`, fd);
    },
    onSuccess: (a) => {
      setAnalysis(a);
      setMapping(a.mapping);
      setHeaderRow(a.headerRow);
      setLocationColumns(Object.fromEntries(a.locationColumns.map((c) => [String(c.index), c.suggestedLocationId ?? ""])));
      setStep("map");
    },
    onError: (e) => toast("error", e.message),
  });
  const runPreview = useMutation({
    mutationFn: () => api.post<Preview>(`/projects/${projectId}/boq/import/preview`, form(importFields())),
    onSuccess: (p) => {
      setPreview(p);
      setFilter(p.errorCount + p.warningCount > 0 ? "issues" : "all");
      setStep("preview");
    },
    onError: (e) => toast("error", e.message),
  });
  const commit = useMutation({
    mutationFn: () => api.post<CommitResult>(`/projects/${projectId}/boq/import/commit`, form({ ...importFields(), mode })),
    onSuccess: async (r) => {
      if (r.variation) {
        toast("ok", `${L("boq")} imported as revision ${r.revision.number}: draft ${inSentence(L("variation"))} ${r.variation.code} with ${r.variation.lineCount} ${r.variation.lineCount === 1 ? "change" : "changes"}. Check it, then submit it for ${inSentence(L("approval"))}.`);
      } else if (preview?.confirmed) {
        toast("ok", `${L("boq")} imported as revision ${r.revision.number}: no quantity or rate differs from the confirmed ${L("boq")}`);
      } else {
        toast("ok", `${L("boq")} imported: ${r.created} new, ${r.updated} updated${r.removed ? `, ${r.removed} removed` : ""}${r.allocationsCreated ? `, ${r.allocationsCreated} quantities placed at ${inSentence(L("location", "many"))}` : ""}. Revision ${r.revision.number}.`);
      }
      const skipped = [...r.allocationsSkipped, ...r.skipped];
      if (skipped.length) toast("error", `Not imported: ${skipped.slice(0, 3).join("; ")}${skipped.length > 3 ? " ..." : ""}`);
      await onDone();
      onClose();
      if (r.variation) await navigate({ to: "/projects/$projectId/variations/$variationId", params: { projectId, variationId: r.variation.id } });
    },
    onError: (e) => toast("error", e.message),
  });

  const pick = (f: File | undefined) => {
    if (!f) return;
    if (!/\.xlsx?$/i.test(f.name)) {
      toast("error", "Choose an Excel file (.xls or .xlsx).");
      return;
    }
    setFile(f);
    analyse.mutate({ f });
  };

  const missingRequired = FIELDS.filter((f) => f.required && mapping[f.key] === undefined);
  const shown = useMemo(() => (preview ? (filter === "issues" ? preview.items.filter((i) => i.issues.length) : preview.items) : []), [preview, filter]);

  const footer =
    step === "map" ? (
      <>
        <Button onClick={() => setStep("upload")}>Back</Button>
        <Button variant="primary" disabled={missingRequired.length > 0} loading={runPreview.isPending} onClick={() => runPreview.mutate()}>
          Check rows
        </Button>
      </>
    ) : step === "preview" ? (
      <>
        <Button onClick={() => setStep("map")}>Back to columns</Button>
        <Button variant="primary" disabled={!preview || preview.errorCount > 0 || preview.items.length === 0} loading={commit.isPending} onClick={() => commit.mutate()}>
          {preview?.confirmed ? `Create draft ${inSentence(L("variation"))}` : mode === "replace" ? `Replace with ${preview?.items.length ?? 0} items` : `Import ${preview?.items.length ?? 0} items`}
        </Button>
      </>
    ) : undefined;

  return (
    <Modal
      open
      onClose={onClose}
      size="xl"
      title="Import BOQ from Excel"
      subtitle={
        <span className="flex items-center gap-2">
          {(["upload", "map", "preview"] as const).map((s, i) => (
            <span key={s} className={cn("flex items-center gap-2", step === s ? "font-medium text-brand-600" : "")}>
              {i > 0 && <span className="text-slate-300">/</span>}
              {i + 1}. {s === "upload" ? "Choose file" : s === "map" ? "Match columns" : "Check and import"}
            </span>
          ))}
        </span>
      }
      footer={footer}
    >
      {step === "upload" && (
        <div
          onDragOver={(e) => {
            e.preventDefault();
            setDragOver(true);
          }}
          onDragLeave={() => setDragOver(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragOver(false);
            pick(e.dataTransfer.files[0]);
          }}
          className={cn("flex flex-col items-center justify-center rounded-xl border-2 border-dashed px-6 py-16 text-center transition-colors", dragOver ? "border-brand-500 bg-brand-50" : "border-brand-200")}
        >
          <div className="mb-5 grid size-16 place-items-center rounded-full bg-brand-100 text-brand-600">
            <UploadCloud className="size-7" />
          </div>
          <p className="text-xl font-semibold">Drop your BOQ Excel file here</p>
          <p className="mt-2 max-w-lg text-[0.9375rem] text-muted">
            .xls or .xlsx, any layout. Title rows, notes, split item codes, sub-items like a) b), "R/o" items, tower-wise quantity columns and units like Cum are understood. Nothing is saved until you confirm.
          </p>
          <input ref={input} type="file" accept=".xls,.xlsx" className="hidden" onChange={(e) => pick(e.target.files?.[0])} />
          <Button variant="primary" className="mt-6" loading={analyse.isPending} onClick={() => input.current?.click()}>
            Choose file
          </Button>
        </div>
      )}

      {step === "map" && analysis && (
        <div className="space-y-6">
          <div className="flex flex-wrap items-center gap-3 rounded-xl bg-tile-lavender px-5 py-4 text-sm">
            <FileSpreadsheet className="size-5 text-brand-600" />
            <span className="font-medium">{file?.name}</span>
            {analysis.sheets.length > 1 ? (
              <select
                aria-label="Sheet"
                className="h-8 rounded-lg border border-line bg-white px-2 text-sm"
                value={analysis.sheet}
                onChange={(e) => file && analyse.mutate({ f: file, sheet: e.target.value })}
              >
                {analysis.sheets.map((s) => (
                  <option key={s} value={s}>
                    Sheet: {s}
                  </option>
                ))}
              </select>
            ) : (
              <span className="text-muted">Sheet "{analysis.sheet}"</span>
            )}
            <span className="text-muted">
              {analysis.headerDetected ? `Header found on row ${analysis.headerRow + 1}. Columns matched automatically; check them below.` : "Header not recognised. Match the columns below."}
            </span>
          </div>
          {!analysis.looksLikeBoq && (
            <div className="flex items-start gap-3 rounded-xl border border-amber-200 bg-amber-50 px-5 py-4 text-sm text-amber-900">
              <AlertTriangle className="mt-0.5 size-5 shrink-0 text-warn" />
              <span>No quantity or rate column found on this sheet. It looks like a budget, summary or report rather than a BOQ. Pick another sheet, or match the columns by hand.</span>
            </div>
          )}
          <div className="grid gap-x-6 gap-y-4 md:grid-cols-2 xl:grid-cols-4">
            {FIELDS.map((f) => (
              <Field key={f.key} label={`${f.label}${f.required ? " *" : ""}`} hint={f.hint}>
                <Select
                  value={mapping[f.key] ?? ""}
                  onChange={(e) =>
                    setMapping((m) => {
                      const n = { ...m };
                      if (e.target.value === "") delete n[f.key];
                      else n[f.key] = Number(e.target.value);
                      return n;
                    })
                  }
                  className={cn(f.required && mapping[f.key] === undefined && "border-amber-400")}
                >
                  <option value="">Not in file</option>
                  {analysis.columns.map((c) => (
                    <option key={c.index} value={c.index}>
                      {colLetter(c.index)}: {c.header ?? "(no header)"}
                    </option>
                  ))}
                </Select>
              </Field>
            ))}
          </div>
          {analysis.locationColumns.length > 0 && (
            <div className="rounded-xl border border-line p-5">
              <div className="mb-4 flex items-start gap-3">
                <div className="grid size-9 shrink-0 place-items-center rounded-full bg-brand-100 text-brand-600">
                  <MapPinned className="size-4" />
                </div>
                <div>
                  <p className="text-[0.9375rem] font-semibold">Quantities by {inSentence(L("location"))}</p>
                  <p className="text-sm text-muted">
                    These columns hold quantity per {inSentence(L("location"))}. Match each to a project {inSentence(L("location"))} and the quantities are placed there automatically.
                  </p>
                </div>
              </div>
              <div className="grid gap-x-6 gap-y-3 md:grid-cols-2 xl:grid-cols-3">
                {analysis.locationColumns.map((c) => (
                  <Field key={c.index} label={`${colLetter(c.index)}: ${c.header}`}>
                    <Select value={locationColumns[String(c.index)] ?? ""} onChange={(e) => setLocationColumns((m) => ({ ...m, [String(c.index)]: e.target.value }))}>
                      <option value="">Do not place</option>
                      {locations.data?.map((l) => (
                        <option key={l.id} value={l.id}>
                          {"\u00a0".repeat(l.depth * 3)}
                          {l.name}
                        </option>
                      ))}
                    </Select>
                  </Field>
                ))}
              </div>
              {locations.data?.length === 0 && <p className="mt-3 text-sm text-warn">This project has no {inSentence(L("location", "many"))} yet. Create them first to place quantities automatically.</p>}
            </div>
          )}
          <div>
            <p className="mb-2 text-sm font-medium">First rows of the file</p>
            <div className="overflow-x-auto rounded-xl border border-line">
              <table className="w-full text-sm">
                <thead className="bg-slate-50 text-left text-[0.8125rem] text-muted">
                  <tr>
                    {analysis.columns.map((c) => {
                      const field = FIELDS.find((f) => mapping[f.key] === c.index);
                      return (
                        <th key={c.index} className="whitespace-nowrap px-3 py-2 font-medium">
                          <span className="text-slate-400">{colLetter(c.index)}</span> {c.header}
                          {field && (
                            <Badge tone="brand" className="ml-2">
                              {field.label}
                            </Badge>
                          )}
                        </th>
                      );
                    })}
                  </tr>
                </thead>
                <tbody>
                  {analysis.sampleRows.map((r, i) => (
                    <tr key={i} className="border-t border-line">
                      {analysis.columns.map((c) => (
                        <td key={c.index} className="max-w-[20rem] truncate px-3 py-2">
                          {r[c.index] ?? ""}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {step === "preview" && preview && (
        <div className="space-y-6">
          <div className="grid grid-cols-2 gap-4 xl:grid-cols-4">
            <StatTile tone="lavender" label="Items found" value={preview.items.length} sub={`${preview.newCount} new, ${preview.updateCount} update existing`} />
            {preview.totalAmount === null ? (
              // The role does not see contract money (ADR 0019), so the API leaves the total out.
              <StatTile tone="blue" label="Priced items" value={preview.items.filter((i) => i.isLeaf).length} sub="Rates are not shown for your role" />
            ) : (
              <StatTile tone="blue" label="Total value" value={formatMoneyShort(preview.totalAmount)} sub="Quantity x rate of all items" />
            )}
            <StatTile tone={preview.errorCount ? "peach" : "mint"} label="Errors" value={preview.errorCount} valueTone={preview.errorCount ? "bad" : "ok"} sub={preview.errorCount ? "Fix in Excel, then upload again" : "Ready to import"} />
            <StatTile tone="peach" label="Warnings" value={preview.warningCount} valueTone={preview.warningCount ? "warn" : undefined} sub={preview.allocationCount ? `${preview.allocationCount} quantities placed at ${inSentence(L("location", "many"))}` : "Do not block the import"} />
          </div>
          {preview.skippedRows.length > 0 && <SkippedSummary rows={preview.skippedRows} />}
          {preview.confirmed ? (
            <div role="note" className="flex items-start gap-3 rounded-xl border border-brand-200 bg-brand-50 px-5 py-4 text-sm text-ink">
              <Info className="mt-0.5 size-5 shrink-0 text-brand-600" />
              <span>
                The {L("boq")} is confirmed, so importing changes nothing on the contract. {preview.changedCount} changed {preview.changedCount === 1 ? "item" : "items"} and {preview.newCount} new{" "}
                {preview.newCount === 1 ? "item" : "items"} become a draft {inSentence(L("variation"))} for you to check and submit for {inSentence(L("approval"))}.
              </span>
            </div>
          ) : (
            preview.updateCount + preview.existingNotInFile > 0 && (
              <div className="space-y-3 rounded-xl border border-line px-5 py-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <p className="text-sm font-medium">This project already has a {L("boq")}</p>
                  <Segmented
                    value={mode}
                    onChange={setMode}
                    options={[
                      { value: "merge", label: "Update and add" },
                      { value: "replace", label: `Replace the ${L("boq")}` },
                    ]}
                  />
                </div>
                <p className="text-[0.8125rem] text-muted">
                  {mode === "merge"
                    ? "Items with the same code are updated and new codes are added. Items not in this file stay as they are."
                    : "Items with the same code are updated, new codes are added, and items not in this file are removed. Kept as a new revision."}
                </p>
                {preview.existingNotInFile > 0 && (
                  <div className="flex items-start gap-3 rounded-lg bg-amber-50 px-4 py-3 text-sm text-amber-900">
                    <AlertTriangle className="mt-0.5 size-5 shrink-0 text-warn" />
                    <span>
                      {preview.existingNotInFile} {preview.existingNotInFile === 1 ? "item is" : "items are"} not in this file.{" "}
                      {mode === "replace"
                        ? "Replacing removes them."
                        : `They stay as they are.${preview.updateCount === 0 ? ` Nothing in this file matches them, so importing adds a second set of items: choose replace if this file is the new ${L("boq")}.` : ""}`}
                    </span>
                  </div>
                )}
              </div>
            )
          )}
          <div className="flex items-center justify-between">
            <Segmented
              value={filter}
              onChange={setFilter}
              options={[
                { value: "issues", label: `Rows with issues (${preview.items.filter((i) => i.issues.length).length})` },
                { value: "all", label: `All rows (${preview.items.length})` },
              ]}
            />
            {preview.errorCount === 0 && (
              <span className="flex items-center gap-2 text-sm text-ok">
                <CheckCircle2 className="size-4" /> No errors. Warnings do not block the import.
              </span>
            )}
          </div>
          <div className="max-h-[26.25rem] overflow-auto rounded-xl border border-line">
            <table className="w-full text-sm">
              <thead className="sticky top-0 bg-slate-50 text-left text-[0.8125rem] text-muted">
                <tr>
                  <th className="px-3 py-2 font-medium">Row</th>
                  <th className="px-3 py-2 font-medium">Code</th>
                  <th className="px-3 py-2 font-medium">Description</th>
                  <th className="px-3 py-2 font-medium">Unit</th>
                  <th className="px-3 py-2 text-right font-medium">Quantity</th>
                  <th className="px-3 py-2 text-right font-medium">Rate</th>
                  <th className="px-3 py-2 font-medium">Issues</th>
                </tr>
              </thead>
              <tbody>
                {shown.length === 0 && (
                  <tr>
                    <td colSpan={7} className="px-3 py-8 text-center text-muted">
                      No rows with issues.
                    </td>
                  </tr>
                )}
                {shown.map((it) => (
                  <tr key={`${it.rowNumber}-${it.code}`} className={cn("border-t border-line align-top", it.issues.some((x) => x.level === "error") && "bg-red-50/50")}>
                    <td className="tabular px-3 py-2 text-muted">{it.rowNumber}</td>
                    <td className={cn("whitespace-nowrap px-3 py-2", !it.isLeaf && "font-semibold")} style={{ paddingLeft: 12 + (it.code.split(".").length - 1) * 12 }}>
                      {it.code}
                    </td>
                    <td className={cn("max-w-[26.25rem] px-3 py-2", !it.isLeaf && "font-semibold")}>{it.name}</td>
                    <td className="px-3 py-2">{it.unit ?? ""}</td>
                    <td className="tabular px-3 py-2 text-right">{it.isLeaf ? formatQty(it.quantity) : ""}</td>
                    <td className="tabular px-3 py-2 text-right">{it.isLeaf && it.rate !== null ? formatMoney(it.rate) : ""}</td>
                    <td className="px-3 py-2">
                      {it.issues.map((x, i) => (
                        <div key={i} className={cn("flex items-start gap-1.5", x.level === "error" ? "text-bad" : "text-warn")}>
                          {x.level === "error" ? <XCircle className="mt-0.5 size-3.5 shrink-0" /> : <AlertTriangle className="mt-0.5 size-3.5 shrink-0" />}
                          {x.message}
                        </div>
                      ))}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </Modal>
  );
}

function SkippedSummary({ rows }: { rows: { rowNumber: number; reason: string }[] }) {
  const groups = new Map<string, number[]>();
  for (const r of rows) groups.set(r.reason, [...(groups.get(r.reason) ?? []), r.rowNumber]);
  const priced = groups.get("Priced row without a code (check in Excel)");
  return (
    <div className={cn("rounded-xl border px-5 py-4 text-sm", priced ? "border-amber-200 bg-amber-50 text-amber-900" : "border-line bg-slate-50 text-muted")}>
      <p className="mb-1 font-medium text-ink">{rows.length} rows not imported</p>
      <ul className="space-y-0.5">
        {[...groups.entries()].map(([reason, nums]) => (
          <li key={reason}>
            {reason}: {nums.length} {nums.length === 1 ? "row" : "rows"} ({nums.slice(0, 8).join(", ")}
            {nums.length > 8 ? " ..." : ""})
          </li>
        ))}
      </ul>
    </div>
  );
}
