import { ENTITY_DEFINITIONS, type EntityKey, IMPORT_MAX_BYTES, type ImportAction, type ImportAnalysis, type ImportBatchView, type ImportComparison, type ImportFieldView, type ImportFormatsView, type ImportReplace, type ImportRowsPage, type ImportUpload, isBlocking, isImportAnalysis } from "@pmis/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, CheckCircle2, Download, EyeOff, FileSpreadsheet, FolderKanban, Loader2, UploadCloud, XCircle } from "lucide-react";
import { useLayoutEffect, useRef, useState } from "react";
import { Modal, useToast } from "@/components/overlay";
import { BoqPairingPanel } from "@/features/boq/BoqPairingPanel";
import { Badge, Button, Field, Segmented, Select, StatTile } from "@/components/ui";
import { api, downloadFile, invalidateGaps } from "@/lib/api";
import { cn } from "@/lib/cn";
import { inSentence, useLabels, withLabels } from "@/lib/labels";
import { CalendarChoice } from "./CalendarChoice";
import { ACTION_LABEL, ACTION_TONE, cellText, colLetter, importPaths, isRunning } from "./imports";
import { choose, countChosen, missingOutcome, NO_CHOICES, type RebaseChoices, rebaseInput } from "./rebase";
import { Choice, MissingRecords, ReplaceQuestion, type ReplaceMode } from "./ReplaceQuestion";
import { sourceFieldsLine } from "./source-fields";

type Step = "upload" | "project" | "map" | "check";
/** "missing" lists the records the file does not have, while the import rebases them. */
type Filter = ImportAction | "all" | "missing";

const PAGE = 100;
/** The checked rows' issues column: pinned to the right edge with a soft edge, so it shows however many columns are mapped. */
const ISSUES_COLUMN = "sticky right-0 w-[18rem] min-w-[18rem] shadow-[inset_1px_0_0_var(--color-line),-6px_0_8px_-6px_rgb(15_23_42/0.12)]";
/** The issues column of a page of rows without any: narrow and in the flow, so it hides none of the mapped columns. */
const NO_ISSUES_COLUMN = "w-[6rem] min-w-[6rem] text-muted";
const STEPS: { key: Step; label: string }[] = [
  { key: "upload", label: "Choose file" },
  { key: "project", label: "Choose project" },
  { key: "map", label: "Match columns" },
  { key: "check", label: "Check and import" },
];

/**
 * Schedule files (MS Project, Primavera P6 through the converter) read into one table whose headers are always on the
 * first row: no header row to pick. A converted file with several projects gives one sheet per project ("<code>
 * <name>"), so its sheet is the project.
 */
const SCHEDULE_READERS = new Set(["msproject", "converted_schedule"]);
const MULTI_PROJECT_READER = "converted_schedule";
const hasProjects = (a: ImportAnalysis) => a.reader === MULTI_PROJECT_READER && a.sheets.length > 1;

/**
 * The generic import wizard (domain model 20.2, ADR 0021) for any entity with an import adapter: upload, match
 * columns (saved per person), dry run with per-cell errors, confirm. Large files are checked and saved in the
 * background; the wizard follows their status, and the import log keeps them if the wizard is closed. A file that has
 * to be converted first (a schedule from MS Project or Primavera P6) is read in the background too: the upload step
 * follows the batch until it is read, then shows the columns.
 */
export function ImportWizard(props: WizardProps) {
  // The files the entity's import reads, from the API's readers (Excel; schedules also MS Project and Primavera P6).
  // The dialog opens once they are known, so its title ("... from Excel") and the file types read complete from the
  // first frame; if the API cannot say, it opens without them and the API judges the file alone.
  const formats = useQuery({ queryKey: ["import-formats", props.entity], queryFn: () => api.get<ImportFormatsView>(`/imports/formats/${props.entity}`), staleTime: Infinity });
  if (formats.isPending) return null;
  return <Wizard {...props} formats={formats.data ?? null} />;
}

interface WizardProps {
  entity: EntityKey;
  projectId: string | null;
  onClose: () => void;
  onDone: () => Promise<unknown> | void;
}

function Wizard({ entity, projectId, onClose, onDone, formats }: WizardProps & { formats: ImportFormatsView | null }) {
  const L = useLabels();
  const toast = useToast();
  const qc = useQueryClient();
  const def = ENTITY_DEFINITIONS[entity];
  const paths = importPaths(entity, projectId);
  const many = inSentence(L(def.labelKey, "many"));
  const keyWords = def.businessKey.map((k) => inSentence(withLabels(def.fields.find((f) => f.key === k)?.label ?? k, L))).join(" and ");
  const [step, setStep] = useState<Step>("upload");
  const [fileName, setFileName] = useState("");
  const [analysis, setAnalysis] = useState<ImportAnalysis | null>(null);
  const [mapping, setMapping] = useState<Record<string, number>>({});
  const [filter, setFilter] = useState<Filter>("all");
  const [offset, setOffset] = useState(0);
  const [dragOver, setDragOver] = useState(false);
  /** The uploaded batch while its file is read in the background. */
  const [reading, setReading] = useState<ImportBatchView | null>(null);
  /** Grouped fields the person added to choose a column for. */
  const [added, setAdded] = useState<string[]>([]);
  // BOQ merge (plan C7, P3): the import waits while pairs are not decided; the pairing panel says why.
  const [pairingBlock, setPairingBlock] = useState<string | null>(null);
  /** The project picked on the project step, before the columns of its sheet are read. */
  const [project, setProject] = useState<string | null>(null);
  /** Use the schedule file's calendar for the project on import (offered on the check step when they differ). */
  const [adoptCalendar, setAdoptCalendar] = useState(false);
  /** What to do with the records that are there already (ADR 0047), asked on the check step. */
  const [mode, setMode] = useState<ReplaceMode | null>(null);
  const [choices, setChoices] = useState<RebaseChoices>(NO_CHOICES);
  const [confirming, setConfirming] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const batchId = analysis?.batch.id ?? null;
  const extensions = formats?.extensions ?? [];
  const formatLabel = formats?.label ?? "";
  const severalFormats = (formats?.names.length ?? 0) > 1;

  const batch = useQuery({
    queryKey: ["import-batch", batchId],
    queryFn: () => api.get<ImportBatchView>(`/imports/batches/${batchId}`),
    enabled: !!batchId && step === "check",
    refetchInterval: (q) => (q.state.data && isRunning(q.state.data.status) ? 1500 : false),
  });
  const b = batch.data;
  const checked = !!b && (b.status === "validated" || b.status === "committed");
  const rows = useQuery({
    queryKey: ["import-rows", batchId, filter, offset, b?.validatedAt, b?.committedAt],
    queryFn: () => api.get<ImportRowsPage>(`/imports/batches/${batchId}/rows?offset=${offset}&limit=${PAGE}${filter === "all" ? "" : `&action=${filter}`}`),
    enabled: checked && filter !== "missing",
    placeholderData: (prev) => prev,
  });
  const comparison = useQuery({
    queryKey: ["import-comparison", batchId, b?.validatedAt],
    queryFn: () => api.get<ImportComparison>(`/imports/batches/${batchId}/comparison`),
    enabled: b?.status === "validated",
    staleTime: Infinity,
  });
  const cmp = comparison.data;
  // A file that says just what is there leaves nothing to ask.
  const asks = !!b && !!cmp?.asks && (cmp.missing.length > 0 || b.counts.create + b.counts.update > 0);
  const rebasing = asks && mode === "rebase";
  const outcome = rebasing ? [...missingOutcome(choices, cmp.missing).values()] : [];
  const undecided = outcome.filter((o) => o.choice === null).length;
  const removing = outcome.filter((o) => o.choice === "remove").length;
  const issuesColumn = rows.data?.rows.some((r) => r.issues.length) ? ISSUES_COLUMN : NO_ISSUES_COLUMN;
  // The rows box never shrinks while one check is shown: a filter with fewer rows would otherwise make the dialog
  // shorter, and the centred dialog would jump under the pointer.
  const rowsBox = useRef<HTMLDivElement>(null);
  const [rowsBoxMin, setRowsBoxMin] = useState({ batchId: "", px: 0 });
  const rowsShown = step === "check" && checked;
  useLayoutEffect(() => {
    const box = rowsBox.current;
    if (!box) return;
    const key = batchId ?? "";
    // Resize observers report after layout and before paint, so the shorter dialog is never drawn.
    const observer = new ResizeObserver(() => setRowsBoxMin((m) => (m.batchId !== key ? { batchId: key, px: box.offsetHeight } : box.offsetHeight > m.px ? { batchId: key, px: box.offsetHeight } : m)));
    observer.observe(box);
    return () => observer.disconnect();
  }, [batchId, rowsShown]);

  const finish = async (done: ImportBatchView) => {
    const c = done.counts;
    const n = (x: number) => x.toLocaleString("en-IN");
    toast("ok", `Imported: ${n(c.create)} new, ${n(c.update)} updated${done.removed ? `, ${n(done.removed)} removed` : ""}${c.skip ? `, ${n(c.skip)} unchanged` : ""}${c.error ? `. ${n(c.error)} ${c.error === 1 ? "row with errors was" : "rows with errors were"} not imported` : ""}.`);
    // The import ran in a job after its commit request returned, so the gaps it closed refresh only now.
    await Promise.all([qc.invalidateQueries({ queryKey: ["import-log"] }), invalidateGaps(qc)]);
    await onDone();
    onClose();
  };

  const upload = useMutation({
    mutationFn: async (f: File) => {
      const fd = new FormData();
      fd.append("file", f);
      const up = await api.post<ImportUpload>(paths.upload, fd);
      if (isImportAnalysis(up)) return up;
      // Converted in the background: follow the batch until its file is read.
      let v = up.batch;
      try {
        while (v.reading) {
          setReading(v);
          await new Promise((r) => setTimeout(r, 1500));
          v = await api.get<ImportBatchView>(`/imports/batches/${v.id}`);
        }
      } finally {
        setReading(null);
      }
      if (v.status === "failed") throw new Error(v.error ?? "The file could not be read.");
      return api.get<ImportAnalysis>(`/imports/batches/${v.id}/analysis`);
    },
    onSuccess: (a) => {
      setAnalysis(a);
      setMapping(a.mapping);
      // A file of several projects asks which one first; one project goes straight to the columns.
      setProject(hasProjects(a) ? null : a.sheet);
      setStep(hasProjects(a) ? "project" : "map");
    },
    onError: (e) => toast("error", e.message),
  });
  const relayout = useMutation({
    mutationFn: (layout: { sheet: string; headerRow?: number; next?: Step }) =>
      api.get<ImportAnalysis>(`/imports/batches/${batchId}/analysis?sheet=${encodeURIComponent(layout.sheet)}${layout.headerRow === undefined ? "" : `&headerRow=${layout.headerRow}`}`),
    onSuccess: (a, layout) => {
      setAnalysis(a);
      setMapping(a.mapping);
      if (layout.next) setStep(layout.next);
    },
    onError: (e) => toast("error", e.message),
  });
  const dryRun = useMutation({
    mutationFn: () => api.post<ImportBatchView>(`/imports/batches/${batchId}/dry-run`, { sheet: analysis!.sheet, headerRow: analysis!.headerRow, mapping }),
    onSuccess: (v) => {
      qc.setQueryData(["import-batch", batchId], v);
      setFilter(v.counts.error ? "error" : "all");
      setOffset(0);
      setMode(null);
      setChoices(NO_CHOICES);
      setStep("check");
    },
    onError: (e) => toast("error", e.message),
  });
  // A large file is saved in the background: follow the batch until the job is done.
  const commit = useMutation({
    mutationFn: async () => {
      const replace: ImportReplace | null = !asks || !mode ? null : mode === "override" ? { mode, revision: cmp.revision } : rebaseInput(choices, cmp);
      let v = await api.post<ImportBatchView>(`/imports/batches/${batchId}/commit`, { ...(adoptCalendar && analysis?.calendar?.canAdopt ? { adoptCalendar: true } : {}), ...(replace ? { replace } : cmp ? { revision: cmp.revision } : {}) });
      qc.setQueryData(["import-batch", batchId], v);
      while (isRunning(v.status)) {
        await new Promise((r) => setTimeout(r, 1500));
        v = await api.get<ImportBatchView>(`/imports/batches/${batchId}`);
        qc.setQueryData(["import-batch", batchId], v);
      }
      return v;
    },
    onSettled: () => setConfirming(false),
    onSuccess: async (v) => {
      if (v.status === "committed") await finish(v);
      else toast("error", v.error ?? "The import was not saved.");
    },
    onError: (e) => toast("error", e.message),
  });
  const template = useMutation({
    mutationFn: () => downloadFile(paths.template, `${def.fileName}-template.xlsx`),
    onError: (e) => toast("error", e.message),
  });

  const extensionList = extensions.join(", ").replace(/, ([^,]*)$/, " or $1");
  const aFile = `${/^[aeiou]/i.test(formatLabel) ? "an" : "a"} ${formatLabel} file`;
  // "Drop your Excel file here"; a schedule, which comes in several formats, by what it is.
  const fileWord = (formats?.names.length ?? 0) > 3 ? inSentence(withLabels(def.title, L)) : formatLabel;
  const pick = (f: File | undefined) => {
    if (!f) return;
    // When the formats are not known the API judges the file alone.
    if (formats && !extensions.some((e) => f.name.toLowerCase().endsWith(e))) return toast("error", `Choose ${aFile} (${extensionList}).`);
    if (f.size > IMPORT_MAX_BYTES) return toast("error", `The file is larger than ${IMPORT_MAX_BYTES / 1024 / 1024} MB.`);
    setFileName(f.name);
    upload.mutate(f);
  };

  const fields = analysis?.fields ?? [];
  // Fields a reader writes for the import itself (a schedule's source fields) are matched but never shown here.
  const shownFields = fields.filter((f) => !f.hidden);
  const hiddenColumns = new Set(fields.filter((f) => f.hidden && mapping[f.key] !== undefined).map((f) => mapping[f.key]!));
  const shownColumns = (analysis?.headers ?? []).map((h, i) => ({ header: h, index: i })).filter((c) => !hiddenColumns.has(c.index));
  // Grouped fields (quantities per location) show only when matched or added, under their heading.
  const plain = shownFields.filter((f) => !f.group);
  const groups = [...new Set(fields.flatMap((f) => (f.group ? [f.group] : [])))].map((g) => ({ name: g, fields: fields.filter((f) => f.group === g) }));
  const setColumn = (key: string, value: string) =>
    setMapping((m) => {
      const n = Object.fromEntries(Object.entries(m).filter(([k, c]) => k !== key && String(c) !== value));
      if (value !== "") n[key] = Number(value);
      return n;
    });
  const columnSelect = (f: ImportFieldView) => (
    <Field key={f.key} label={`${f.header}${f.required ? " *" : ""}`} hint={f.guidance}>
      <Select aria-label={f.header} value={mapping[f.key] ?? ""} onChange={(e) => setColumn(f.key, e.target.value)} className={cn(f.required && mapping[f.key] === undefined && "border-amber-400")}>
        <option value="">Not in file</option>
        {shownColumns.map(({ header: h, index: i }) => (
          <option key={i} value={i}>
            {colLetter(i)}: {h ?? "(no header)"}
          </option>
        ))}
      </Select>
    </Field>
  );
  const missingKey = fields.filter((f) => f.businessKey && f.required && mapping[f.key] === undefined);
  // Mapped columns, then the fields the import looks up when the file has no column for them (a vendor's legal name and address).
  const mappedFields = fields.filter((f) => mapping[f.key] !== undefined || f.lookedUp);
  // What the import will do once the choices are followed; an override adds every row it can.
  const adding = !b ? 0 : rebasing ? countChosen(choices.added, "add", b.counts.create) : b.counts.create;
  const changing = !b ? 0 : rebasing ? countChosen(choices.changed, "file", b.counts.update) : b.counts.update;
  const toWrite = asks && mode === "override" && b ? b.counts.create + b.counts.update + b.counts.skip : adding + changing;
  const n = (x: number) => x.toLocaleString("en-IN");
  const waiting = !checked
    ? null
    : comparison.isLoading
      ? "Comparing with what is there"
      : comparison.error
        ? comparison.error.message
        : asks && !mode
          ? "Choose Override or Rebase first"
          : undecided
            ? `Choose Keep or Remove for ${n(undecided)} missing in the file`
            : null;
  const importLabel = !checked
    ? "Import"
    : asks && mode === "override"
      ? `Override ${n(cmp.existing)} ${many}`
      : toWrite + removing === 0
        ? "Nothing to import"
        : rebasing
          ? [adding && `${n(adding)} new`, changing && `${n(changing)} changed`, removing && `${n(removing)} removed`].filter(Boolean).join(", ").replace(/^/, "Save: ")
          : `Import ${n(toWrite)} ${toWrite === 1 ? "row" : "rows"}`;

  const footer =
    step === "project" ? (
      <>
        <Button onClick={() => setStep("upload")}>Back</Button>
        <Button variant="primary" disabled={!project} loading={relayout.isPending} onClick={() => project && relayout.mutate({ sheet: project, next: "map" })}>
          Next
        </Button>
      </>
    ) : step === "map" ? (
      <>
        <Button onClick={() => setStep(analysis && hasProjects(analysis) ? "project" : "upload")}>Back</Button>
        <Button variant="primary" disabled={missingKey.length > 0 || relayout.isPending} loading={dryRun.isPending} onClick={() => dryRun.mutate()}>
          Check rows
        </Button>
      </>
    ) : step === "check" ? (
      <>
        <Button disabled={!checked || commit.isPending} onClick={() => setStep("map")}>
          Back to columns
        </Button>
        <span className="inline-flex" title={pairingBlock /* plan C7, P3 */ ?? waiting ?? undefined}>
          <Button variant="primary" disabled={!b || b.status !== "validated" || toWrite + removing === 0 || !!waiting || !!pairingBlock} loading={commit.isPending || b?.status === "committing"} onClick={() => (asks && mode === "override" ? setConfirming(true) : commit.mutate())}>
            {importLabel}
          </Button>
        </span>
      </>
    ) : undefined;

  return (
    <Modal
      open
      onClose={onClose}
      size="xl"
      title={formatLabel ? `Import ${many} from ${formatLabel}` : `Import ${many}`}
      subtitle={
        <span className="flex items-center gap-2">
          {STEPS.filter((s) => s.key !== "project" || (analysis && hasProjects(analysis))).map((s, i) => (
            <span key={s.key} className={cn("flex items-center gap-2", step === s.key && "font-medium text-brand-600")}>
              {i > 0 && <span className="text-slate-300">/</span>}
              {i + 1}. {s.label}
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
          <p className="text-xl font-semibold">{fileWord ? `Drop your ${fileWord} file here` : "Drop your file here"}</p>
          <p className="mt-2 max-w-lg text-balance text-[0.9375rem] text-muted">
            {extensions.length > 0 && `${severalFormats ? `${formatLabel} (${extensionList})` : extensionList}. `}Columns are matched by their headers, and rows to existing {many} by their {keyWords}, so a file can be imported again to update them. Nothing is saved until you confirm.
          </p>
          <input ref={input} type="file" accept={extensions.join(",")} className="hidden" aria-label="File to import" onChange={(e) => pick(e.target.files?.[0])} />
          {reading && (
            <p className="mt-5 flex items-center gap-2 text-sm text-muted" role="status">
              <Loader2 className="size-4 animate-spin text-brand-600" />
              {reading.error ?? `Reading ${fileName}. Large files can take a minute.`}
            </p>
          )}
          <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
            <Button variant="primary" loading={upload.isPending} onClick={() => input.current?.click()}>
              Choose file
            </Button>
            <Button loading={template.isPending} onClick={() => template.mutate()}>
              <Download className="size-4" /> Download template
            </Button>
          </div>
        </div>
      )}

      {step === "project" && analysis && (
        <div className="space-y-5">
          <div className="flex flex-wrap items-center gap-3 rounded-xl bg-tile-lavender px-5 py-4 text-sm">
            <FileSpreadsheet className="size-5 text-brand-600" />
            <span className="font-medium">{fileName}</span>
            <span className="text-muted">This file holds {analysis.sheets.length} projects. Choose the one to import.</span>
          </div>
          <div role="radiogroup" aria-label="Project" className="grid gap-3 md:grid-cols-2">
            {analysis.sheets.map((s) => (
              <label
                key={s}
                className={cn(
                  "flex cursor-pointer items-center gap-3 rounded-xl border px-5 py-4 transition-colors",
                  project === s ? "border-brand-500 bg-brand-50 ring-1 ring-brand-500" : "border-line hover:border-brand-300 hover:bg-slate-50",
                )}
              >
                <input type="radio" name="project" value={s} checked={project === s} onChange={() => setProject(s)} className="sr-only" />
                <span className={cn("grid size-9 shrink-0 place-items-center rounded-full", project === s ? "bg-brand-600 text-white" : "bg-brand-100 text-brand-600")}>
                  <FolderKanban className="size-4" />
                </span>
                <span className="min-w-0">
                  <span className="block truncate font-medium">{s}</span>
                  {analysis.sheetRows?.[s] !== undefined && (
                    <span className="block text-[0.8125rem] text-muted">
                      {analysis.sheetRows[s].toLocaleString("en-IN")} {inSentence(L(def.labelKey, analysis.sheetRows[s] === 1 ? "one" : "many"))}
                    </span>
                  )}
                </span>
              </label>
            ))}
          </div>
        </div>
      )}

      {step === "map" && analysis && (
        <div className="space-y-6">
          <div className="flex flex-wrap items-center gap-3 rounded-xl bg-tile-lavender px-5 py-4 text-sm">
            <FileSpreadsheet className="size-5 text-brand-600" />
            <span className="font-medium">{fileName}</span>
            {hasProjects(analysis) ? (
              <select
                aria-label="Project"
                className="h-8 rounded-lg border border-line bg-white px-2 text-sm"
                value={analysis.sheet}
                onChange={(e) => {
                  setProject(e.target.value);
                  relayout.mutate({ sheet: e.target.value });
                }}
              >
                {analysis.sheets.map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
              </select>
            ) : SCHEDULE_READERS.has(analysis.reader) ? null : analysis.sheets.length > 1 ? (
              <select aria-label="Sheet" className="h-8 rounded-lg border border-line bg-white px-2 text-sm" value={analysis.sheet} onChange={(e) => relayout.mutate({ sheet: e.target.value })}>
                {analysis.sheets.map((s) => (
                  <option key={s} value={s}>
                    Sheet: {s}
                  </option>
                ))}
              </select>
            ) : (
              <span className="text-muted">Sheet "{analysis.sheet}"</span>
            )}
            {!SCHEDULE_READERS.has(analysis.reader) && (
              <select
                aria-label="Header row"
                className="h-8 rounded-lg border border-line bg-white px-2 text-sm"
                value={analysis.headerRow}
                onChange={(e) => relayout.mutate({ sheet: analysis.sheet, headerRow: Number(e.target.value) })}
              >
                {Array.from({ length: Math.max(20, analysis.headerRow + 1) }, (_, i) => (
                  <option key={i} value={i}>
                    Headers on row {i + 1}
                  </option>
                ))}
              </select>
            )}
            <span className="text-muted">
              {analysis.dataRows.toLocaleString("en-IN")} data {analysis.dataRows === 1 ? "row" : "rows"}. Columns are matched automatically; check them below.
            </span>
          </div>
          {analysis.ignored.length > 0 && (
            <div role="note" className="flex items-start gap-3 rounded-xl border border-amber-200 bg-amber-50 px-5 py-4 text-sm text-amber-900">
              <EyeOff className="mt-0.5 size-5 shrink-0 text-warn" />
              <span>
                {analysis.ignored.map((c) => `"${c.header}"`).join(", ")} {analysis.ignored.length === 1 ? "is" : "are"} not read: your role does not see{" "}
                {analysis.ignored.length === 1 ? "this field" : "these fields"}, so the import leaves {analysis.ignored.length === 1 ? "it" : "them"} unchanged.
              </span>
            </div>
          )}
          <div className="grid gap-x-6 gap-y-4 md:grid-cols-2 xl:grid-cols-4">{plain.map(columnSelect)}</div>
          {groups.map((g) => {
            const shown = g.fields.filter((f) => mapping[f.key] !== undefined || added.includes(f.key));
            const rest = g.fields.filter((f) => !shown.includes(f));
            return (
              <section key={g.name} aria-label={g.name} className="space-y-4 rounded-xl border border-line px-5 py-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <p className="text-sm font-medium">{g.name}</p>
                  {rest.length > 0 && (
                    <select
                      aria-label={`Add a column: ${g.name}`}
                      className="h-8 rounded-lg border border-line bg-white px-2 text-sm"
                      value=""
                      onChange={(e) => {
                        const key = e.target.value;
                        if (key) setAdded((a) => [...a, key]);
                      }}
                    >
                      <option value="">Add a column...</option>
                      {rest.map((f) => (
                        <option key={f.key} value={f.key}>
                          {f.header}
                        </option>
                      ))}
                    </select>
                  )}
                </div>
                {shown.length > 0 ? (
                  <div className="grid gap-x-6 gap-y-4 md:grid-cols-2 xl:grid-cols-4">{shown.map(columnSelect)}</div>
                ) : (
                  <p className="text-sm text-muted">No column of the file matches one. Add one if the file has such a column.</p>
                )}
              </section>
            );
          })}
          {missingKey.length > 0 && (
            <p className="flex items-center gap-2 text-sm text-warn">
              <AlertTriangle className="size-4" /> Match {missingKey.map((f) => f.header).join(" and ")}: rows are matched to existing {many} by it.
            </p>
          )}
          <div>
            <p className="mb-2 text-sm font-medium">First rows of the file</p>
            <div className="overflow-x-auto rounded-xl border border-line">
              <table className="w-full text-sm">
                <thead className="bg-slate-50 text-left text-[0.8125rem] text-muted">
                  <tr>
                    {shownColumns.map(({ header: h, index: i }) => {
                      const field = shownFields.find((f) => mapping[f.key] === i);
                      return (
                        <th key={i} className="whitespace-nowrap px-3 py-2 font-medium">
                          <span className="text-slate-400">{colLetter(i)}</span> {h}
                          {field && (
                            <Badge tone="brand" className="ml-2">
                              {field.header}
                            </Badge>
                          )}
                        </th>
                      );
                    })}
                  </tr>
                </thead>
                <tbody>
                  {analysis.sample.length === 0 && (
                    <tr>
                      <td colSpan={Math.max(shownColumns.length, 1)} className="px-3 py-6 text-center text-muted">
                        No rows under the header.
                      </td>
                    </tr>
                  )}
                  {analysis.sample.map((r, i) => (
                    <tr key={i} className="border-t border-line">
                      {shownColumns.map(({ index: c }) => (
                        <td key={c} className="max-w-[20rem] truncate px-3 py-2">
                          {r[c] ?? ""}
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

      {step === "check" && (!b || isRunning(b.status)) && (
        <div className="flex flex-col items-center justify-center px-6 py-16 text-center" role="status">
          <Loader2 className="mb-5 size-10 animate-spin text-brand-600" />
          <p className="text-xl font-semibold">{b?.status === "committing" ? "Importing" : "Checking"} {b ? `${b.totalRows.toLocaleString("en-IN")} rows` : "rows"}</p>
          <p className="mt-2 max-w-lg text-[0.9375rem] text-muted">
            Large files run in the background. You can close this window: the import carries on and shows in the import log, where you can come back to it.
          </p>
        </div>
      )}

      {step === "check" && b?.status === "failed" && (
        <div className="flex items-start gap-3 rounded-xl border border-red-200 bg-red-50 px-5 py-4 text-sm text-red-800">
          <XCircle className="mt-0.5 size-5 shrink-0" />
          <span>The check failed: {b.error}. Go back to the columns and check again.</span>
        </div>
      )}

      {step === "check" && b && checked && (
        <div className="space-y-6">
          <div className="grid grid-cols-2 gap-4 xl:grid-cols-4">
            <StatTile tone="lavender" label={`New ${many}`} value={b.counts.create.toLocaleString("en-IN")} sub="Rows with a key not seen before" />
            <StatTile tone="blue" label="Updates" value={b.counts.update.toLocaleString("en-IN")} sub="Only the changed cells are written" />
            <StatTile tone="mint" label="No change" value={b.counts.skip.toLocaleString("en-IN")} sub="Same as saved, or rows left out" />
            {/* Warning-toned only when some rows cannot be imported; at none it reads as all clear. */}
            <StatTile
              tone={b.counts.error ? "peach" : "mint"}
              label="Errors"
              value={b.counts.error.toLocaleString("en-IN")}
              valueTone={b.counts.error ? "bad" : "ok"}
              sub={b.counts.error ? "These rows are not imported" : "Every row can be imported"}
            />
          </div>
          {asks && b.status === "validated" && (
            <ReplaceQuestion
              comparison={cmp}
              many={many}
              place={inSentence(L("project"))}
              mode={mode}
              onChange={(m) => {
                setMode(m);
                setOffset(0);
                setFilter(m === "rebase" && cmp.missing.length ? "missing" : b.counts.error ? "error" : "all");
              }}
            />
          )}
          {analysis?.calendar && b.status === "validated" && <CalendarChoice calendar={analysis.calendar} checked={adoptCalendar} onChange={setAdoptCalendar} />}
          {b.warnings.length > 0 && (
            <div role="note" aria-label="Warnings" className="flex items-start gap-3 rounded-xl border border-amber-200 bg-amber-50 px-5 py-4 text-sm text-amber-900">
              <AlertTriangle className="mt-0.5 size-5 shrink-0 text-warn" />
              {b.warnings.length === 1 ? (
                <span>{b.warnings[0]}</span>
              ) : (
                <div className="min-w-0 flex-1">
                  <p className="font-medium">
                    {b.warnings.length} warnings. Confirming imports these rows anyway, so check them first.
                  </p>
                  <ul className="mt-2 max-h-40 list-disc space-y-1 overflow-y-auto pl-5">
                    {b.warnings.map((w) => (
                      <li key={w}>{w}</li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          )}
          {/* BOQ merge (plan C7): pair rows with draft items whose codes came from a schedule. */}
          {entity === "boq_item" && b.status === "validated" && <BoqPairingPanel batchId={b.id} onBlockChange={setPairingBlock} onImportWithoutPairing={() => commit.mutate()} importing={commit.isPending} />}
          {b.error && (
            <div className="flex items-start gap-3 rounded-xl border border-red-200 bg-red-50 px-5 py-4 text-sm text-red-800">
              <XCircle className="mt-0.5 size-5 shrink-0" />
              <span>The import was not saved: {b.error}</span>
            </div>
          )}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <Segmented
              value={filter}
              onChange={(f) => {
                setFilter(f);
                setOffset(0);
              }}
              options={[
                ...(rebasing ? [{ value: "missing" as const, label: `Missing in file (${n(cmp.missing.length)})` }] : []),
                { value: "all" as const, label: `All (${b.totalRows.toLocaleString("en-IN")})` },
                { value: "error" as const, label: `Errors (${b.counts.error})` },
                { value: "create" as const, label: `New (${b.counts.create})` },
                { value: "update" as const, label: `Updates (${b.counts.update})` },
                { value: "skip" as const, label: `No change (${b.counts.skip})` },
              ]}
            />
            {rebasing && filter === "missing" && cmp.missing.length > 0 ? (
              <span className="flex items-center gap-2 text-sm text-muted">
                All missing:
                <Choice
                  label="All missing in the file"
                  value={choices.missingOf.size ? null : choices.missing}
                  options={[
                    { value: "keep", label: "Keep all" },
                    { value: "remove", label: "Remove all" },
                  ]}
                  onChange={(c) => setChoices((x) => ({ ...x, missing: c, missingOf: new Map() }))}
                />
              </span>
            ) : rebasing && filter === "update" && b.counts.update > 0 ? (
              <span className="flex items-center gap-2 text-sm text-muted">
                All changed:
                <Choice
                  label="All changed"
                  value={choices.changed.except.length ? null : choices.changed.default}
                  options={[
                    { value: "file", label: "Use file" },
                    { value: "saved", label: "Keep old" },
                  ]}
                  onChange={(c) => setChoices((x) => ({ ...x, changed: { default: c, except: [] } }))}
                />
              </span>
            ) : rebasing && filter === "create" && b.counts.create > 0 ? (
              <span className="flex items-center gap-2 text-sm text-muted">
                All new:
                <Choice
                  label="All new"
                  value={choices.added.except.length ? null : choices.added.default}
                  options={[
                    { value: "add", label: "Add all" },
                    { value: "skip", label: "Leave out all" },
                  ]}
                  onChange={(c) => setChoices((x) => ({ ...x, added: { default: c, except: [] } }))}
                />
              </span>
            ) : b.counts.error === 0 ? (
              <span className="flex items-center gap-2 text-sm text-ok">
                <CheckCircle2 className="size-4" /> No errors
              </span>
            ) : null}
          </div>
          {rebasing && filter === "missing" ? (
            <MissingRecords entity={entity} comparison={cmp} fields={[...mappedFields].filter((f) => !f.hidden).sort((x, y) => Number(y.businessKey) - Number(x.businessKey)).slice(0, 5)} choices={choices} onChange={setChoices} />
          ) : (
          <>
          <div ref={rowsBox} style={rowsBoxMin.batchId === (batchId ?? "") && rowsBoxMin.px ? { minHeight: rowsBoxMin.px } : undefined} className="max-h-[26.25rem] overflow-auto rounded-xl border border-line">
            {/* The issues stay in view at the right edge only on a page of rows that has some. */}
            <table className="w-full text-sm" aria-label="Rows">
              <thead className="sticky top-0 z-10 bg-slate-50 text-left text-[0.8125rem] text-muted">
                <tr>
                  <th className="px-3 py-2 font-medium">Row</th>
                  <th className="px-3 py-2 font-medium">Result</th>
                  {rebasing && <th className="px-3 py-2 font-medium">What to do</th>}
                  {mappedFields.map((f) => (
                    <th key={f.key} className="whitespace-nowrap px-3 py-2 font-medium">
                      {f.header}
                    </th>
                  ))}
                  {/* Issues stay in view at the right edge while the mapped columns scroll under them. */}
                  <th className={cn("px-3 py-2 font-medium bg-slate-50", issuesColumn)}>Issues</th>
                </tr>
              </thead>
              <tbody>
                {rows.data?.rows.length === 0 && (
                  <tr>
                    <td colSpan={mappedFields.length + (rebasing ? 4 : 3)} className="px-3 py-8 text-center text-muted">
                      No rows here.
                    </td>
                  </tr>
                )}
                {rows.data?.rows.map((r) => (
                  <tr key={r.rowNumber} aria-label={`Row ${r.rowNumber}`} className={cn("border-t border-line align-top", r.action === "error" ? "bg-red-50" : "bg-white")}>
                    <td className="tabular px-3 py-2 text-muted">{r.rowNumber}</td>
                    <td className="px-3 py-2">
                      {/* A skipped row with no record is not a record at all (a total, a note): left out, with the reason. */}
                      <Badge tone={ACTION_TONE[r.action]}>{r.action === "skip" && !r.recordId && !r.businessKey ? "Left out" : ACTION_LABEL[r.action]}</Badge>
                    </td>
                    {rebasing && (
                      <td className="px-3 py-1.5">
                        {r.action === "update" && (
                          <Choice
                            label={`What to do with row ${r.rowNumber}`}
                            value={choices.changed.except.includes(r.rowNumber) === (choices.changed.default === "file") ? "saved" : "file"}
                            options={[
                              { value: "file", label: "Use file" },
                              { value: "saved", label: "Keep old" },
                            ]}
                            onChange={(c) => setChoices((x) => ({ ...x, changed: choose(x.changed, r.rowNumber, c) }))}
                          />
                        )}
                        {r.action === "create" && (
                          <Choice
                            label={`What to do with row ${r.rowNumber}`}
                            value={choices.added.except.includes(r.rowNumber) === (choices.added.default === "add") ? "skip" : "add"}
                            options={[
                              { value: "add", label: "Add" },
                              { value: "skip", label: "Leave out" },
                            ]}
                            onChange={(c) => setChoices((x) => ({ ...x, added: choose(x.added, r.rowNumber, c) }))}
                          />
                        )}
                      </td>
                    )}
                    {mappedFields.map((f) => {
                      const issue = r.issues.find((i) => i.field === f.key && isBlocking(i));
                      const changed = r.action === "update" && r.before && f.key in r.before;
                      return (
                        <td key={f.key} title={issue?.message} className={cn("max-w-[16rem] px-3 py-2", issue && "bg-red-100/70 text-red-800 ring-1 ring-red-200 ring-inset")}>
                          <span className={cn("block truncate", changed && "font-medium")}>{f.hidden && !f.lookedUp ? sourceFieldsLine(r.values[f.key]) : cellText(entity, f.key, r.values[f.key], L)}</span>
                          {changed && <span className="block truncate text-[0.8125rem] text-muted line-through">{(f.hidden && !f.lookedUp ? sourceFieldsLine(r.before![f.key]) : cellText(entity, f.key, r.before![f.key], L)) || "empty"}</span>}
                        </td>
                      );
                    })}
                    <td className={cn("bg-inherit px-3 py-2", issuesColumn)}>
                      {r.issues.map((x, i) => (
                        <div key={i} className={cn("flex items-start gap-1.5", isBlocking(x) ? "text-bad" : "text-amber-800")}>
                          {isBlocking(x) ? <XCircle className="mt-0.5 size-3.5 shrink-0" /> : <AlertTriangle className="mt-0.5 size-3.5 shrink-0 text-warn" />}
                          <span>
                            {x.column !== null && <span className="font-medium">{colLetter(x.column)}: </span>}
                            {x.message}
                          </span>
                        </div>
                      ))}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {rows.data && rows.data.total > PAGE && (
            <div className="flex items-center justify-end gap-3 text-sm text-muted">
              <span className="tabular">
                {(offset + 1).toLocaleString("en-IN")} to {Math.min(offset + PAGE, rows.data.total).toLocaleString("en-IN")} of {rows.data.total.toLocaleString("en-IN")}
              </span>
              <Button size="sm" disabled={offset === 0 || rows.isFetching} onClick={() => setOffset((o) => Math.max(0, o - PAGE))}>
                Previous
              </Button>
              <Button size="sm" disabled={offset + PAGE >= rows.data.total || rows.isFetching} onClick={() => setOffset((o) => o + PAGE)}>
                Next
              </Button>
            </div>
          )}
          </>
          )}
        </div>
      )}
      {confirming && b && cmp && (
        <Modal
          open
          onClose={() => setConfirming(false)}
          title={`Override the ${n(cmp.existing)} existing ${many}?`}
          footer={
            <>
              <Button disabled={commit.isPending} onClick={() => setConfirming(false)}>
                Cancel
              </Button>
              <Button variant="danger" loading={commit.isPending} disabled={commit.isPending} onClick={() => commit.mutate()}>
                Override
              </Button>
            </>
          }
        >
          <p className="text-[0.9375rem]">
            All {n(cmp.existing)} {many} are removed, with their links to work, and the {n(toWrite)} in {fileName || "the file"} take their place.
            {b.counts.error > 0 && ` ${n(b.counts.error)} ${b.counts.error === 1 ? "row with errors is" : "rows with errors are"} not imported.`} You can undo this with Revert in the import log.
          </p>
        </Modal>
      )}
    </Modal>
  );
}
