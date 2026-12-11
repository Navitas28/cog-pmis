import { useMutation } from "@tanstack/react-query";
import { AlertTriangle, CheckCircle2, FileSpreadsheet, UploadCloud, XCircle } from "lucide-react";
import { useMemo, useRef, useState } from "react";
import { Modal, useToast } from "@/components/overlay";
import { Badge, Button, Field, Segmented, Select, StatTile } from "@/components/ui";
import { api } from "@/lib/api";
import { cn } from "@/lib/cn";
import { formatMoney, formatMoneyShort, formatQty } from "@/lib/format";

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
  totalAmount: number;
  newCount: number;
  updateCount: number;
  existingNotInFile: number;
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
  const input = useRef<HTMLInputElement>(null);

  const form = (extra: Record<string, string> = {}) => {
    const fd = new FormData();
    fd.append("file", file!);
    for (const [k, v] of Object.entries(extra)) fd.append(k, v);
    return fd;
  };

  const analyse = useMutation({
    mutationFn: (f: File) => {
      const fd = new FormData();
      fd.append("file", f);
      return api.post<Analysis>(`/projects/${projectId}/boq/import/analyse`, fd);
    },
    onSuccess: (a) => {
      setAnalysis(a);
      setMapping(a.mapping);
      setHeaderRow(a.headerRow);
      setStep("map");
    },
    onError: (e) => toast("error", e.message),
  });
  const runPreview = useMutation({
    mutationFn: () => api.post<Preview>(`/projects/${projectId}/boq/import/preview`, form({ headerRow: String(headerRow), mapping: JSON.stringify(mapping), sheet: analysis!.sheet })),
    onSuccess: (p) => {
      setPreview(p);
      setFilter(p.errorCount + p.warningCount > 0 ? "issues" : "all");
      setStep("preview");
    },
    onError: (e) => toast("error", e.message),
  });
  const commit = useMutation({
    mutationFn: () => api.post<{ created: number; updated: number }>(`/projects/${projectId}/boq/import/commit`, form({ headerRow: String(headerRow), mapping: JSON.stringify(mapping), sheet: analysis!.sheet })),
    onSuccess: async (r) => {
      toast("ok", `BOQ imported: ${r.created} new, ${r.updated} updated`);
      await onDone();
      onClose();
    },
    onError: (e) => toast("error", e.message),
  });

  const pick = (f: File | undefined) => {
    if (!f) return;
    if (!/\.xlsx$/i.test(f.name)) {
      toast("error", "Choose an .xlsx file. Older .xls files must be saved as .xlsx first.");
      return;
    }
    setFile(f);
    analyse.mutate(f);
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
          Import {preview?.items.length ?? 0} items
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
          <p className="mt-2 max-w-lg text-[15px] text-muted">Any layout works. Title rows, merged cells, sub-items like 1.1.a and units like Cum are understood. Nothing is saved until you confirm.</p>
          <input ref={input} type="file" accept=".xlsx" className="hidden" onChange={(e) => pick(e.target.files?.[0])} />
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
            <span className="text-muted">Sheet "{analysis.sheet}"</span>
            <span className="text-muted">
              {analysis.headerDetected ? `Header found on row ${analysis.headerRow + 1}. Columns matched automatically; check them below.` : "Header not recognised. Match the columns below."}
            </span>
          </div>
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
          <div>
            <p className="mb-2 text-sm font-medium">First rows of the file</p>
            <div className="overflow-x-auto rounded-xl border border-line">
              <table className="w-full text-sm">
                <thead className="bg-slate-50 text-left text-[13px] text-muted">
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
                        <td key={c.index} className="max-w-[320px] truncate px-3 py-2">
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
            <StatTile tone="blue" label="Total value" value={formatMoneyShort(preview.totalAmount)} sub="Quantity x rate of all items" />
            <StatTile tone={preview.errorCount ? "peach" : "mint"} label="Errors" value={preview.errorCount} valueTone={preview.errorCount ? "bad" : "ok"} sub={preview.errorCount ? "Fix in Excel, then upload again" : "Ready to import"} />
            <StatTile tone="peach" label="Warnings" value={preview.warningCount} valueTone={preview.warningCount ? "warn" : undefined} sub={`${preview.skippedRows.length} rows skipped (subtotals, blanks)`} />
          </div>
          {preview.existingNotInFile > 0 && (
            <div className="flex items-start gap-3 rounded-xl border border-amber-200 bg-amber-50 px-5 py-4 text-sm text-amber-900">
              <AlertTriangle className="mt-0.5 size-5 shrink-0 text-warn" />
              <span>
                This project already has {preview.existingNotInFile} BOQ {preview.existingNotInFile === 1 ? "item" : "items"} whose codes are not in this file. They stay as they are.
                {preview.updateCount === 0 && " Nothing in this file matches them, so importing adds a second set of items. If this file replaces the old BOQ, check that the item codes match."}
              </span>
            </div>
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
          <div className="max-h-[420px] overflow-auto rounded-xl border border-line">
            <table className="w-full text-sm">
              <thead className="sticky top-0 bg-slate-50 text-left text-[13px] text-muted">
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
                    <td className={cn("max-w-[420px] px-3 py-2", !it.isLeaf && "font-semibold")}>{it.name}</td>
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
