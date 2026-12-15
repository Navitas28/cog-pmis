import { HELP_CHECKLIST_STATUSES, type HelpChecklistEntry, type HelpChecklistStatus, type HelpStepId } from "@pmis/shared";
import { useId, useState } from "react";
import { useToast } from "@/components/overlay";
import { Button, Card, CardBody, ErrorNote } from "@/components/ui";
import { textareaClass } from "@/features/approvals/approval-ui";
import { cn } from "@/lib/cn";
import { formatDateTime, formatTimeAgo } from "@/lib/format";
import { checklistNoteError, needsNote, STATUS_STYLE, STATUS_TITLES } from "./help-model";
import { useSaveChecklistEntry } from "./hooks";

const NOTE_MAX = 2000;

/**
 * The tester's result for one step: Not started, Passed, Failed or Blocked, with a note that says what failed or what
 * blocked the step (required for those two, the same rule the API applies). Give it `key={stepId}` so a new step starts
 * from its own saved state.
 */
export function ChecklistControl({ stepId, entry }: { stepId: HelpStepId; entry: HelpChecklistEntry | undefined }) {
  const saved: { status: HelpChecklistStatus; note: string } = { status: entry?.status ?? "not_started", note: entry?.note ?? "" };
  const [status, setStatus] = useState(saved.status);
  const [note, setNote] = useState(saved.note);
  const [tried, setTried] = useState(false);
  const save = useSaveChecklistEntry();
  const toast = useToast();
  const noteId = useId();
  const labelId = useId();

  const error = checklistNoteError(status, note);
  const changed = status !== saved.status || note.trim() !== saved.note.trim();
  const noteRequired = needsNote(status);

  const submit = () => {
    setTried(true);
    if (error) return;
    save.mutate(
      { stepId, input: { status, note: note.trim() === "" ? null : note.trim() } },
      {
        onSuccess: (e) => {
          setTried(false);
          setNote(e.note ?? "");
          toast("ok", `Step ${stepId} saved as ${STATUS_TITLES[e.status].toLowerCase()}`);
        },
      },
    );
  };

  return (
    <Card>
      <CardBody className="space-y-4 px-5 pb-5 pt-5">
        <div>
          <p id={labelId} className="font-semibold text-ink">
            Your result
          </p>
          <p className="mt-0.5 text-[0.8125rem] text-muted">
            {entry?.updatedAt && entry.status !== "not_started" ? (
              <>
                Saved <span title={formatDateTime(entry.updatedAt)}>{formatTimeAgo(entry.updatedAt).replace(/^\p{Lu}/u, (c) => c.toLowerCase())}</span>
              </>
            ) : (
              "Record it once you have run the step."
            )}
          </p>
        </div>

        <div role="radiogroup" aria-labelledby={labelId} className="grid grid-cols-2 gap-2">
          {HELP_CHECKLIST_STATUSES.map((s) => (
            <button
              key={s}
              type="button"
              role="radio"
              aria-checked={status === s}
              onClick={() => setStatus(s)}
              className={cn(
                "flex h-10 items-center gap-2 rounded-xl border px-3 text-sm font-medium transition-colors",
                status === s ? "border-brand-500 bg-brand-50 text-brand-700 ring-1 ring-brand-500" : "border-line bg-white text-ink hover:border-slate-300 hover:bg-slate-50",
              )}
            >
              <span className={cn("size-2.5 shrink-0 rounded-full", STATUS_STYLE[s].dot)} aria-hidden />
              {STATUS_TITLES[s]}
            </button>
          ))}
        </div>

        <div>
          <label htmlFor={noteId} className="mb-1.5 flex items-baseline justify-between gap-2 text-sm font-medium text-ink">
            Note
            <span className="text-[0.8125rem] font-normal text-muted">{noteRequired ? "Required" : "Optional"}</span>
          </label>
          <textarea
            id={noteId}
            value={note}
            maxLength={NOTE_MAX}
            rows={4}
            onChange={(e) => setNote(e.target.value)}
            aria-invalid={tried && !!error}
            aria-describedby={`${noteId}-hint`}
            placeholder={status === "failed" ? "What you saw, and what the step says you should see" : status === "blocked" ? "What stopped you from running the step" : "Anything worth knowing"}
            className={cn(textareaClass, "block min-h-[6rem] resize-y text-sm", tried && error && "border-bad focus:border-bad focus:ring-red-100")}
          />
          <p id={`${noteId}-hint`} className={cn("mt-1 text-[0.8125rem]", tried && error ? "text-bad" : "text-muted")}>
            {tried && error ? error : "Give the action number and the role you were signed in as."}
          </p>
        </div>

        {save.error && <ErrorNote error={save.error} compact />}

        <Button variant="primary" className="w-full" disabled={!changed} loading={save.isPending} onClick={submit}>
          Save result
        </Button>
      </CardBody>
    </Card>
  );
}
