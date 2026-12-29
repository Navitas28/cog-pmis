import { type BoqScheduleInput, type BoqSchedulePreview, type DateSpan, type ImportBatchView, type ScheduleOrigin, spanProblem } from "@pmis/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, CalendarClock, CalendarPlus, X } from "lucide-react";
import { type FormEvent, useMemo, useState } from "react";
import { Modal, useToast } from "@/components/overlay";
import { Badge, Button, ErrorNote, Field, Input, PageLoading } from "@/components/ui";
import { useAccess } from "@/features/auth/session";
import { isRunning } from "@/features/imports/imports";
import { api, invalidateGaps } from "@/lib/api";
import { formatCount, formatDate } from "@/lib/format";
import { inSentence, useLabels } from "@/lib/labels";
import { DateTable } from "./DateTable";
import { dateProblems, groupedDates, type ItemDates, rowDates, withDate } from "./boq-schedule-dates";

const previewKey = (projectId: string) => ["schedule-from-boq", projectId] as const;
const originKey = (projectId: string) => ["schedule-origin", projectId] as const;

/** The preview, for people who may build a schedule and see the BOQ; asked again on every visit, as the BOQ changes. */
function usePreview(projectId: string, enabled: boolean) {
  const { can } = useAccess();
  const allowed = can("schedule", "create") && can("boq", "view");
  const query = useQuery({
    queryKey: previewKey(projectId),
    queryFn: () => api.get<BoqSchedulePreview>(`/projects/${projectId}/schedule/from-boq`),
    enabled: enabled && allowed,
    refetchOnMount: "always",
  });
  return { allowed, query };
}

/** "Build from BOQ", for the schedule page while there is no schedule. Disabled, saying why, while the BOQ is empty. */
export function BuildFromBoqButton({ projectId, onDone }: { projectId: string; onDone?: () => Promise<unknown> | void }) {
  const L = useLabels();
  const [open, setOpen] = useState(false);
  const { allowed, query } = usePreview(projectId, true);
  if (!allowed) return null;
  const empty = query.data?.blocked === "no_items";
  return (
    <>
      <span className="inline-flex" title={empty ? `Add or import ${inSentence(L("boq_item", "many"))} first` : undefined}>
        <Button disabled={!query.data || query.data.blocked !== null} onClick={() => setOpen(true)}>
          <CalendarPlus className="size-4" /> Build from {inSentence(L("boq"))}
        </Button>
      </span>
      {open && <BuildFromBoqDialog projectId={projectId} onClose={() => setOpen(false)} onDone={onDone} />}
    </>
  );
}

/** After a BOQ import, on the BOQ page: offers the schedule while the project has none. */
export function BuildFromBoqOffer({ projectId, onClose }: { projectId: string; onClose: () => void }) {
  const L = useLabels();
  const [open, setOpen] = useState(false);
  const { allowed, query } = usePreview(projectId, true);
  if (!allowed || !query.data || query.data.blocked !== null) return null;
  return (
    <div role="note" aria-label={L("schedule")} className="flex items-center gap-4 rounded-xl border border-brand-200 bg-brand-50 px-5 py-4 text-sm">
      <CalendarPlus className="size-5 shrink-0 text-brand-600" />
      <p className="min-w-0 flex-1">
        This {inSentence(L("project"))} has no {inSentence(L("schedule"))} yet. Build one from these {inSentence(L("boq_item", "many"))} with tentative dates.
      </p>
      <Button size="sm" variant="primary" onClick={() => setOpen(true)}>
        Build {inSentence(L("schedule"))}
      </Button>
      <button type="button" onClick={onClose} className="rounded-lg p-1.5 text-muted hover:bg-white hover:text-ink" aria-label="Dismiss">
        <X className="size-4" />
      </button>
      {open && <BuildFromBoqDialog projectId={projectId} onClose={() => setOpen(false)} onDone={onClose} />}
    </div>
  );
}

/** Says a schedule built from the BOQ still stands on tentative dates, until a baseline or an imported schedule. */
export function TentativeNote({ projectId }: { projectId: string }) {
  const L = useLabels();
  const { can } = useAccess();
  const origin = useQuery({ queryKey: originKey(projectId), queryFn: () => api.get<ScheduleOrigin>(`/projects/${projectId}/schedule/origin`) });
  if (!origin.data?.tentative) return null;
  const schedule = inSentence(L("schedule"));
  return (
    <div role="note" aria-label="Tentative dates" className="flex items-start gap-3 rounded-xl border border-amber-200 bg-amber-50 px-5 py-4 text-sm text-amber-900">
      <CalendarClock className="mt-0.5 size-5 shrink-0" />
      <p>
        <span className="font-medium">These dates are tentative.</span> This {schedule} was built from the {inSentence(L("boq"))}, which does not say in what order the work is done. {can("schedule", "edit") && `Set the real ones with "Edit dates" below. `}
        This note goes away once you freeze a {inSentence(L("baseline"))} or import a {schedule}.
      </p>
    </div>
  );
}

/**
 * Builds the schedule from the BOQ (ADR 0050): the overall tentative dates, then a preview of the activities, whose
 * dates can be changed per item or for a whole group. Nothing is saved before the last button.
 */
function BuildFromBoqDialog({ projectId, onClose, onDone }: { projectId: string; onClose: () => void; onDone?: () => Promise<unknown> | void }) {
  const L = useLabels();
  const toast = useToast();
  const qc = useQueryClient();
  const { query } = usePreview(projectId, true);
  const [step, setStep] = useState<"dates" | "preview">("dates");
  // What the person typed; until then the project's own dates.
  const [typed, setTyped] = useState<Partial<DateSpan>>({});
  const [dates, setDates] = useState<ItemDates>(new Map());
  const p = query.data;
  const period: DateSpan = { start: typed.start ?? p?.start ?? "", finish: typed.finish ?? p?.finish ?? "" };
  const periodProblem = spanProblem(period);
  const rows = p?.rows ?? [];
  const problems = dateProblems(rows, period, dates);
  const items = rows.filter((r) => !r.isSummary).length;
  const boq = inSentence(L("boq"));
  const schedule = inSentence(L("schedule"));
  const activities = (n: number) => `${formatCount(n)} ${inSentence(L("activity", n === 1 ? "one" : "many"))}`;

  const save = useMutation({
    mutationFn: async () => {
      const body: BoqScheduleInput = { revision: p!.revision, ...period, dates: groupedDates(rows, dates) };
      let v = await api.post<ImportBatchView>(`/projects/${projectId}/schedule/from-boq`, body);
      // A large BOQ is saved in the background: follow the batch until it is.
      while (isRunning(v.status)) {
        await new Promise((r) => setTimeout(r, 1500));
        v = await api.get<ImportBatchView>(`/imports/batches/${v.id}`);
      }
      if (v.status !== "committed") throw new Error(v.error ?? `The ${schedule} was not saved.`);
      return v;
    },
    onSuccess: async () => {
      toast("ok", `${L("schedule")} built from the ${boq}: ${activities(items)} with tentative dates.`);
      await Promise.all([...["activities", "baselines", "curve", "forecast"].map((k) => qc.invalidateQueries({ queryKey: [k, projectId] })), qc.invalidateQueries({ queryKey: originKey(projectId) }), qc.invalidateQueries({ queryKey: ["import-log"] }), invalidateGaps(qc)]);
      await onDone?.();
      onClose();
      await qc.invalidateQueries({ queryKey: previewKey(projectId) });
    },
    onError: async (e) => {
      toast("error", e.message);
      await qc.invalidateQueries({ queryKey: previewKey(projectId) });
    },
  });

  const next = (e: FormEvent) => {
    e.preventDefault();
    if (!periodProblem && p) setStep("preview");
  };
  const setPeriod = (field: keyof DateSpan, value: string) => setTyped((t) => ({ ...t, [field]: value }));

  return (
    <Modal
      open
      onClose={onClose}
      size={step === "preview" ? "xl" : "md"}
      title={`Build ${schedule} from ${boq}`}
      subtitle={step === "dates" ? `Each ${inSentence(L("boq_item"))} becomes an ${inSentence(L("activity"))}. Nothing is saved yet.` : `${activities(items)}, ${formatDate(period.start)} to ${formatDate(period.finish)}. Nothing is saved yet.`}
      footer={
        step === "dates" ? (
          <>
            <Button onClick={onClose}>Cancel</Button>
            {/* Keyed apart from Save, so a double click on Preview never lands on it. */}
            <Button key="preview" variant="primary" type="submit" form="boq-schedule-dates" disabled={!p || !!periodProblem}>
              Preview
            </Button>
          </>
        ) : (
          <>
            <Button disabled={save.isPending} onClick={() => setStep("dates")}>
              Back
            </Button>
            <Button key="save" variant="primary" loading={save.isPending} disabled={save.isPending || problems.size > 0 || (p?.problems.length ?? 0) > 0 || !!p?.blocked} onClick={() => save.mutate()}>
              Save {activities(items)}
            </Button>
          </>
        )
      }
    >
      {query.error ? (
        <ErrorNote error={query.error} />
      ) : !p ? (
        <PageLoading />
      ) : step === "dates" ? (
        <form id="boq-schedule-dates" onSubmit={next} className="space-y-5">
          <div className="grid grid-cols-2 gap-5">
            <Field label="Tentative start">
              <Input type="date" value={period.start} max={period.finish || undefined} onChange={(e) => setPeriod("start", e.target.value)} required autoFocus />
            </Field>
            <Field label="Tentative end" error={period.start && period.finish && periodProblem ? periodProblem : undefined}>
              <Input type="date" value={period.finish} min={period.start || undefined} onChange={(e) => setPeriod("finish", e.target.value)} required />
            </Field>
          </div>
          <p className="text-sm text-muted">
            Every {inSentence(L("activity"))} starts with these dates, because the {boq} does not say when each part is done. You can change them for each one, or for a whole group, in the next step.
          </p>
        </form>
      ) : (
        <Preview preview={p} period={period} dates={dates} problems={problems} onChange={(i, field, value) => setDates((d) => withDate(rows, period, d, i, field, value))} />
      )}
    </Modal>
  );
}

function Preview({ preview, period, dates, problems, onChange }: { preview: BoqSchedulePreview; period: DateSpan; dates: ItemDates; problems: Map<string, string>; onChange: (index: number, field: keyof DateSpan, value: string) => void }) {
  const L = useLabels();
  const { rows } = preview;
  const spans = useMemo(() => rowDates(rows, period, dates), [rows, period, dates]);
  const unassigned = rows.filter((r) => !r.isSummary && !r.assigned).length;
  const notes = [
    ...preview.warnings,
    ...(unassigned
      ? [`${formatCount(unassigned)} of these ${inSentence(L("boq_item", "many"))} ${unassigned === 1 ? "is" : "are"} not assigned to a ${inSentence(L("location"))} yet, so no ${inSentence(L("progress"))} or value shows for ${unassigned === 1 ? "it" : "them"} until then. The link is made by itself once you assign ${unassigned === 1 ? "it" : "them"}.`]
      : []),
  ];
  const firstProblem = [...problems][0];
  return (
    <div className="space-y-4">
      {preview.problems.length > 0 && (
        <ul role="alert" className="space-y-1 rounded-xl border border-red-200 bg-red-50 px-5 py-4 text-sm text-red-900">
          {preview.problems.map((x) => (
            <li key={x}>{x}</li>
          ))}
        </ul>
      )}
      {firstProblem && (
        <p role="alert" className="text-sm text-bad">
          {problems.size === 1 ? "1 date needs fixing" : `${formatCount(problems.size)} dates need fixing`}. {firstProblem[0]}: {inSentence(firstProblem[1])}.
        </p>
      )}
      {notes.length > 0 && (
        <div role="note" aria-label="Notes" className="flex items-start gap-3 rounded-xl border border-amber-200 bg-amber-50 px-5 py-4 text-sm text-amber-900">
          <AlertTriangle className="mt-0.5 size-4 shrink-0" />
          <ul className="space-y-1">
            {notes.map((x) => (
              <li key={x}>{x}</li>
            ))}
          </ul>
        </div>
      )}
      <DateTable
        rows={rows}
        spans={spans}
        problems={problems}
        columns={["Tentative start", "Tentative end"]}
        period={period}
        onChange={onChange}
        badge={(i) => !rows[i]!.isSummary && !rows[i]!.assigned && <Badge className="shrink-0">Not assigned</Badge>}
      />
    </div>
  );
}
