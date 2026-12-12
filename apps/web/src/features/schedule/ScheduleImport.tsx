import { useMutation } from "@tanstack/react-query";
import type { DateOrder } from "@pmis/shared";
import { AlertTriangle, CalendarRange, FileSpreadsheet, UploadCloud, XCircle } from "lucide-react";
import { useRef, useState } from "react";
import { Modal, useToast } from "@/components/overlay";
import { Button, Field, Segmented, Select, StatTile } from "@/components/ui";
import { api } from "@/lib/api";
import { cn } from "@/lib/cn";
import { formatDate, formatMoneyShort } from "@/lib/format";
import { useAccess } from "@/features/auth/session";
import { inSentence, useLabels } from "@/lib/labels";

type ScheduleField = "wbs" | "name" | "start" | "finish" | "duration" | "predecessors" | "owner" | "location" | "items";
/** Column choices. labelKey fields are domain words and go through the label helper. */
const FIELDS: { key: ScheduleField; label?: string; labelKey?: [string, "one" | "many"]; suffix?: string; required?: boolean }[] = [
  { key: "wbs", label: "WBS code", required: true },
  { key: "name", labelKey: ["activity", "one"], suffix: " name", required: true },
  { key: "start", label: "Start" },
  { key: "finish", label: "Finish" },
  { key: "duration", label: "Duration (days)" },
  { key: "predecessors", label: "Predecessors" },
  { key: "owner", label: "Owner" },
  { key: "location", labelKey: ["location", "one"] },
  { key: "items", labelKey: ["boq_item", "many"] },
];

interface PreviewActivity {
  row: number;
  wbs: string;
  name: string;
  isSummary: boolean;
  start: string | null;
  finish: string | null;
  /** The text a date was read from, when it was text other than an ISO date. */
  startText: string | null;
  finishText: string | null;
  location: string | null;
  itemCodes: string[];
  linkCount: number;
  linkedValue: number;
}
interface Issue {
  row: number;
  level: "error" | "warning";
  message: string;
}
interface Preview {
  format: "excel" | "msproject";
  dateOrder: DateOrder;
  activities: PreviewActivity[];
  issues: Issue[];
  errorCount: number;
  warningCount: number;
  newCount: number;
  updateCount: number;
  keptCount: number;
  linkCount: number;
  hasLinkColumns: boolean;
  sheet?: string;
  sheets?: string[];
  headerRow?: number;
  mapping?: Partial<Record<ScheduleField, number>>;
  columns?: { index: number; header: string | null }[];
}

const colLetter = (i: number) => {
  let s = "";
  for (let n = i + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
  return s;
};

export function ScheduleImport({ projectId, onClose, onDone }: { projectId: string; onClose: () => void; onDone: () => Promise<void> }) {
  const toast = useToast();
  const L = useLabels();
  const seesValue = useAccess().sees("contract_money");
  const input = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [mapping, setMapping] = useState<Partial<Record<ScheduleField, number>>>({});
  const [showColumns, setShowColumns] = useState(false);
  const [filter, setFilter] = useState<"issues" | "all">("all");
  const [dragOver, setDragOver] = useState(false);

  const form = (f: File, opts: { sheet?: string; mapping?: Partial<Record<ScheduleField, number>>; headerRow?: number } = {}) => {
    const fd = new FormData();
    fd.append("file", f);
    if (opts.sheet) fd.append("sheet", opts.sheet);
    if (opts.headerRow !== undefined) fd.append("headerRow", String(opts.headerRow));
    if (opts.mapping) fd.append("mapping", JSON.stringify(opts.mapping));
    return fd;
  };
  const currentOpts = () => (preview?.format === "excel" ? { sheet: preview.sheet, headerRow: preview.headerRow, mapping } : {});

  const check = useMutation({
    mutationFn: ({ f, opts }: { f: File; opts?: Parameters<typeof form>[1] }) => api.post<Preview>(`/projects/${projectId}/schedule/import/preview`, form(f, opts)),
    onSuccess: (p) => {
      setPreview(p);
      setMapping(p.mapping ?? {});
      setFilter(p.errorCount + p.warningCount > 0 ? "issues" : "all");
      if (p.format === "excel" && FIELDS.some((f) => f.required && p.mapping?.[f.key] === undefined)) setShowColumns(true);
    },
    onError: (e) => toast("error", e.message),
  });
  const commit = useMutation({
    mutationFn: () => api.post<{ created: number; updated: number; linksCreated: number; dependencies: number }>(`/projects/${projectId}/schedule/import/commit`, form(file!, currentOpts())),
    onSuccess: async (r) => {
      toast("ok", `Schedule imported: ${r.created} new, ${r.updated} updated, ${r.linksCreated} links to ${L("boq")} work`);
      await onDone();
      onClose();
    },
    onError: (e) => toast("error", e.message),
  });

  const pick = (f: File | undefined) => {
    if (!f) return;
    if (!/\.(xlsx?|xml)$/i.test(f.name)) {
      toast("error", "Choose an Excel file (.xls, .xlsx) or an MS Project XML export (.xml).");
      return;
    }
    setFile(f);
    setPreview(null);
    check.mutate({ f });
  };

  const issuesByRow = new Map<number, Issue[]>();
  for (const i of preview?.issues ?? []) issuesByRow.set(i.row, [...(issuesByRow.get(i.row) ?? []), i]);
  const shown = preview ? (filter === "issues" ? preview.activities.filter((a) => issuesByRow.has(a.row)) : preview.activities) : [];
  // Issues on rows that are not activities (unreadable rows, missing columns) still need to be shown.
  const orphanIssues = preview ? preview.issues.filter((i) => !preview.activities.some((a) => a.row === i.row)) : [];
  const tasks = preview?.activities.filter((a) => !a.isSummary) ?? [];
  const linkedValue = tasks.reduce((s, a) => s + a.linkedValue, 0);

  return (
    <Modal
      open
      onClose={onClose}
      size="xl"
      title="Import schedule"
      subtitle="Excel programme or MS Project XML. Activities are matched by WBS code, so importing again updates planned dates."
      footer={
        preview && (
          <>
            <Button onClick={() => input.current?.click()}>Choose another file</Button>
            <Button variant="primary" disabled={preview.errorCount > 0 || !preview.activities.length} loading={commit.isPending} onClick={() => commit.mutate()}>
              Import {preview.activities.length} {inSentence(L("activity", "many"))}
            </Button>
          </>
        )
      }
    >
      <input ref={input} type="file" accept=".xls,.xlsx,.xml" className="hidden" onChange={(e) => pick(e.target.files?.[0])} />
      {!preview ? (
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
          <p className="text-xl font-semibold">Drop the schedule file here</p>
          <p className="mt-2 max-w-xl text-[0.9375rem] text-muted">
            Excel with WBS, {inSentence(L("activity"))}, start and finish columns, or an MS Project XML export. Add a column "Location" (a {inSentence(L("location"))} code, or a name path such as
            "Parent &gt; Child") and a column "BOQ items" ("2.2, 2.3") to link each {inSentence(L("activity"))} to its work. In MS Project, use custom text fields with those names. Nothing is
            saved until you confirm.
          </p>
          <Button variant="primary" className="mt-6" loading={check.isPending} onClick={() => input.current?.click()}>
            Choose file
          </Button>
        </div>
      ) : (
        <div className="space-y-6">
          <div className="flex flex-wrap items-center gap-3 rounded-xl bg-tile-lavender px-5 py-4 text-sm">
            {preview.format === "excel" ? <FileSpreadsheet className="size-5 text-brand-600" /> : <CalendarRange className="size-5 text-brand-600" />}
            <span className="font-medium">{file?.name}</span>
            <span className="text-muted">
              {preview.format === "msproject" ? "MS Project XML" : `Sheet "${preview.sheet}", header on row ${(preview.headerRow ?? 0) + 1}`}
              {preview.hasLinkColumns ? `. Links to ${L("boq")} work come from the file.` : `. The file has no ${inSentence(L("location"))} or ${L("boq")} columns, so existing links are kept.`}
              {preview.format === "excel" && preview.activities.some((a) => a.startText || a.finishText) && (
                <> Text dates are read {preview.dateOrder === "month_first" ? "month first (10/21/2026)" : "day first (21/10/2026)"}, as set in Settings.</>
              )}
            </span>
            {preview.format === "excel" && (
              <button className="ml-auto text-sm font-medium text-brand-600 hover:underline" onClick={() => setShowColumns((s) => !s)}>
                {showColumns ? "Hide columns" : "Change columns"}
              </button>
            )}
          </div>

          {showColumns && preview.format === "excel" && (
            <div className="rounded-xl border border-line p-5">
              <div className="grid gap-x-6 gap-y-4 md:grid-cols-3 xl:grid-cols-5">
                {FIELDS.map((f) => (
                  <Field key={f.key} label={`${f.labelKey ? L(f.labelKey[0], f.labelKey[1]) : f.label}${f.suffix ?? ""}${f.required ? " *" : ""}`}>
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
                    >
                      <option value="">Not in file</option>
                      {preview.columns?.map((c) => (
                        <option key={c.index} value={c.index}>
                          {colLetter(c.index)}: {c.header ?? "(no header)"}
                        </option>
                      ))}
                    </Select>
                  </Field>
                ))}
              </div>
              <div className="mt-4 flex justify-end">
                <Button loading={check.isPending} onClick={() => file && check.mutate({ f: file, opts: currentOpts() })}>
                  Check again
                </Button>
              </div>
            </div>
          )}

          <div className="grid grid-cols-2 gap-4 xl:grid-cols-4">
            <StatTile tone="lavender" label={`${L("activity", "many")} found`} value={preview.activities.length} sub={`${preview.newCount} new, ${preview.updateCount} update existing`} />
            <StatTile tone="blue" label="Linked work" value={seesValue ? formatMoneyShort(linkedValue) : tasks.filter((a) => a.linkCount).length} sub={`${tasks.filter((a) => a.linkCount).length} of ${tasks.length} linked to ${L("boq")} work`} />
            <StatTile tone={preview.errorCount ? "peach" : "mint"} label="Errors" value={preview.errorCount} valueTone={preview.errorCount ? "bad" : "ok"} sub={preview.errorCount ? "Fix in the file, then upload again" : "Ready to import"} />
            <StatTile tone="peach" label="Warnings" value={preview.warningCount} valueTone={preview.warningCount ? "warn" : undefined} sub="Do not block the import" />
          </div>
          {preview.keptCount > 0 && (
            <p className="flex items-start gap-3 rounded-xl border border-amber-200 bg-amber-50 px-5 py-4 text-sm text-amber-900">
              <AlertTriangle className="mt-0.5 size-5 shrink-0 text-warn" />
              {preview.keptCount} {inSentence(L("activity", "many"))} already in the project are not in this file. They stay as they are.
            </p>
          )}
          {orphanIssues.length > 0 && (
            <ul className="space-y-1.5 rounded-xl border border-red-200 bg-red-50 px-5 py-4 text-sm text-red-800">
              {orphanIssues.map((i, n) => (
                <li key={n} className="flex items-start gap-2">
                  <XCircle className="mt-0.5 size-4 shrink-0" /> {preview.format === "msproject" ? "Task" : "Row"} {i.row}: {i.message}
                </li>
              ))}
            </ul>
          )}

          {preview.activities.length > 0 && (
            <div>
              <div className="mb-3 flex items-center justify-between">
                <Segmented
                  value={filter}
                  onChange={setFilter}
                  options={[
                    { value: "issues", label: `Rows with issues (${new Set(preview.issues.map((i) => i.row)).size})` },
                    { value: "all", label: `All rows (${preview.activities.length})` },
                  ]}
                />
              </div>
              <div className="max-h-[26.25rem] overflow-auto rounded-xl border border-line">
                <table className="w-full text-sm">
                  <thead className="sticky top-0 bg-slate-50 text-left text-[0.8125rem] text-muted">
                    <tr>
                      <th className="px-3 py-2 font-medium">{preview.format === "msproject" ? "ID" : "Row"}</th>
                      <th className="px-3 py-2 font-medium">WBS</th>
                      <th className="px-3 py-2 font-medium">{L("activity")}</th>
                      <th className="px-3 py-2 font-medium">Start</th>
                      <th className="px-3 py-2 font-medium">Finish</th>
                      <th className="px-3 py-2 font-medium">{L("location")}</th>
                      <th className="px-3 py-2 font-medium">{L("boq_item", "many")}</th>
                      <th className="px-3 py-2 text-right font-medium">Linked work</th>
                    </tr>
                  </thead>
                  <tbody>
                    {shown.map((a) => (
                      <PreviewRow key={`${a.row}-${a.wbs}`} a={a} issues={issuesByRow.get(a.row) ?? []} seesValue={seesValue} />
                    ))}
                    {shown.length === 0 && (
                      <tr>
                        <td colSpan={8} className="px-3 py-8 text-center text-muted">
                          No issues.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}
    </Modal>
  );
}

function PreviewRow({ a, issues, seesValue }: { a: PreviewActivity; issues: Issue[]; seesValue: boolean }) {
  return (
    <>
      <tr className={cn("border-t border-line", a.isSummary && "font-semibold")}>
        <td className="tabular px-3 py-2 text-muted">{a.row}</td>
        <td className="tabular px-3 py-2">{a.wbs}</td>
        <td className="max-w-[17.5rem] truncate px-3 py-2">{a.name}</td>
        <DateCell iso={a.start} text={a.startText} />
        <DateCell iso={a.finish} text={a.finishText} />
        <td className="max-w-[11.25rem] truncate px-3 py-2 text-muted">{a.location ?? ""}</td>
        <td className="max-w-[8.75rem] truncate px-3 py-2 text-muted">{a.itemCodes.join(", ")}</td>
        <td className="tabular whitespace-nowrap px-3 py-2 text-right">{a.linkCount ? (seesValue ? `${formatMoneyShort(a.linkedValue)} (${a.linkCount})` : `${a.linkCount} linked`) : ""}</td>
      </tr>
      {issues.map((i, n) => (
        <tr key={n}>
          <td />
          <td colSpan={7} className={cn("px-3 pb-2 text-[0.8125rem]", i.level === "error" ? "text-bad" : "text-warn")}>
            {i.level === "error" ? "Error" : "Warning"}: {i.message}
          </td>
        </tr>
      ))}
    </>
  );
}

/** A date as read, with the text it was read from when that was text, so a wrong reading is easy to spot. */
function DateCell({ iso, text }: { iso: string | null; text: string | null }) {
  return (
    <td className="tabular whitespace-nowrap px-3 py-2">
      {formatDate(iso)}
      {text && iso && <span className="block text-xs text-muted">from "{text}"</span>}
    </td>
  );
}
