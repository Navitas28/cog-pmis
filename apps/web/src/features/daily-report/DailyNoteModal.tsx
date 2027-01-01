import type { DailyNote } from "@pmis/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Camera, X } from "lucide-react";
import { useRef, useState } from "react";
import { ConfirmButton, Modal, useToast } from "@/components/overlay";
import { Button, Field } from "@/components/ui";
import { textareaClass } from "@/features/approvals/approval-ui";
import { useLabels } from "@/lib/labels";
import { api } from "@/lib/api";
import { formatDate } from "@/lib/format";
import { MAX_PHOTO_BYTES, MAX_PHOTOS_PER_UPLOAD, mediaUrl, photoProblem, upload } from "@/lib/uploads";

/**
 * The caller's own note for a day (ADR 0041): today's work, blockers, tomorrow's plan and photos, every one optional.
 * It opens with what they already wrote that day, so saving again changes the same note. Photos go up once it is saved.
 */
export function DailyNoteModal({ projectId, date, onClose }: { projectId: string; date: string; onClose: () => void }) {
  const L = useLabels();
  const qc = useQueryClient();
  const toast = useToast();
  const picker = useRef<HTMLInputElement>(null);
  const notes = useQuery({ queryKey: ["daily-notes", projectId, date], queryFn: () => api.get<DailyNote[]>(`/projects/${projectId}/daily-notes?date=${date}`) });
  // The note of the person asking: the API marks it editable, and a project manager may see others' as editable too, so ask who wrote it.
  const me = useQuery({ queryKey: ["me-id"], queryFn: async () => (await api.get<{ identity: { id: string } }>("/auth/me")).identity.id });
  const mine = notes.data?.find((n) => n.author?.id === me.data) ?? null;
  const [draft, setDraft] = useState<{ todayWork: string; blockers: string; tomorrowPlan: string } | null>(null);
  const [files, setFiles] = useState<File[]>([]);
  const [problem, setProblem] = useState<string | null>(null);
  const [progress, setProgress] = useState<number | null>(null);
  const ready = notes.isSuccess && me.isSuccess;
  const text = draft ?? { todayWork: mine?.todayWork ?? "", blockers: mine?.blockers ?? "", tomorrowPlan: mine?.tomorrowPlan ?? "" };
  const set = (k: keyof typeof text, v: string) => setDraft({ ...text, [k]: v });

  const removePhoto = useMutation({
    mutationFn: (mediaId: string) => api.del(`/projects/${projectId}/daily-notes/${mine!.id}/photos/${mediaId}`),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["daily-notes", projectId, date] }),
    onError: (e) => toast("error", e.message),
  });
  const removeNote = useMutation({
    mutationFn: () => api.del(`/projects/${projectId}/daily-notes/${mine!.id}`),
    onSuccess: async () => {
      await qc.invalidateQueries();
      toast("ok", "Note deleted");
      onClose();
    },
    onError: (e) => toast("error", e.message),
  });
  const save = useMutation({
    mutationFn: async () => {
      const note = await api.put<DailyNote>(`/projects/${projectId}/daily-notes`, { date, todayWork: text.todayWork, blockers: text.blockers, tomorrowPlan: text.tomorrowPlan });
      let errors: string[] = [];
      let sent = 0;
      if (files.length) {
        setProgress(0);
        try {
          const r = await upload(`/projects/${projectId}/daily-notes/${note.id}/photos`, {}, files, setProgress);
          errors = r.errors;
          sent = r.ready;
        } catch (e) {
          errors = [(e as Error).message];
        }
      }
      return { sent, errors };
    },
    onSuccess: async ({ sent, errors }) => {
      await qc.invalidateQueries();
      if (errors.length) toast("error", `Note saved. ${errors.join(" ")}`);
      else toast("ok", sent ? `Note saved with ${sent} photo${sent === 1 ? "" : "s"}` : "Note saved");
      onClose();
    },
    onError: (e) => {
      setProgress(null);
      toast("error", e.message);
    },
  });

  const pick = (list: FileList | null) => {
    if (!list) return;
    const next = [...files, ...Array.from(list)];
    const bad = next.map(photoProblem).find(Boolean);
    const room = MAX_PHOTOS_PER_UPLOAD - files.length;
    setProblem(bad ?? (list.length > room ? `At most ${MAX_PHOTOS_PER_UPLOAD} photos at a time` : null));
    if (!bad) setFiles(next.slice(0, MAX_PHOTOS_PER_UPLOAD));
    if (picker.current) picker.current.value = "";
  };

  return (
    <Modal
      open
      onClose={onClose}
      size="lg"
      title={L("daily_note")}
      subtitle={`${formatDate(date)}. Everything here is optional; it appears on the daily report next to your name.`}
      footer={
        <>
          {mine && (
            <div className="mr-auto">
              <ConfirmButton loading={removeNote.isPending} confirmLabel="Yes, delete it" warning="The note and its photos are deleted. This cannot be undone." onConfirm={() => removeNote.mutate()}>
                Delete note
              </ConfirmButton>
            </div>
          )}
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" loading={save.isPending} disabled={!ready} onClick={() => save.mutate()}>
            {progress !== null ? `Uploading photos ${Math.round(progress * 100)}%` : "Save note"}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <Field label="Today's work" hint="What was done on site.">
          <textarea aria-label="Today's work" rows={3} maxLength={3000} className={textareaClass} value={text.todayWork} onChange={(e) => set("todayWork", e.target.value)} />
        </Field>
        <Field label="Blockers" hint="Anything holding work up: a drawing, material, access, a decision.">
          <textarea aria-label="Blockers" rows={3} maxLength={3000} className={textareaClass} value={text.blockers} onChange={(e) => set("blockers", e.target.value)} />
        </Field>
        <Field label="Tomorrow's plan">
          <textarea aria-label="Tomorrow's plan" rows={3} maxLength={3000} className={textareaClass} value={text.tomorrowPlan} onChange={(e) => set("tomorrowPlan", e.target.value)} />
        </Field>

        <div>
          <p className="mb-2 text-sm font-medium">Photos</p>
          <div className="flex flex-wrap gap-2">
            {(mine?.photos ?? []).map((p) => (
              <div key={p.id} className="group relative size-20 overflow-hidden rounded-lg border border-line bg-slate-50">
                <img src={mediaUrl(projectId, p.id, "thumb")} alt={p.fileName} className="size-full object-cover" />
                <ConfirmButton
                  confirmLabel="Yes, remove it"
                  warning="The photo is deleted. This cannot be undone."
                  onConfirm={() => removePhoto.mutate(p.id)}
                  trigger={(ask) => (
                    <button type="button" aria-label={`Remove photo ${p.fileName}`} onClick={ask} className="absolute right-1 top-1 rounded-full bg-white/90 p-0.5 text-muted shadow hover:text-bad">
                      <X className="size-3.5" />
                    </button>
                  )}
                />
              </div>
            ))}
            {files.map((f, i) => (
              <div key={`${f.name}-${i}`} className="relative flex size-20 items-center justify-center overflow-hidden rounded-lg border border-dashed border-brand-200 bg-brand-50 p-1 text-center text-[0.6875rem] text-muted">
                <span className="line-clamp-3 break-all">{f.name}</span>
                <button type="button" aria-label={`Remove ${f.name}`} onClick={() => setFiles((l) => l.filter((_, j) => j !== i))} className="absolute right-1 top-1 rounded-full bg-white/90 p-0.5 text-muted shadow hover:text-bad">
                  <X className="size-3.5" />
                </button>
              </div>
            ))}
            <button type="button" onClick={() => picker.current?.click()} className="flex size-20 flex-col items-center justify-center gap-1 rounded-lg border border-dashed border-line text-[0.75rem] text-muted hover:border-brand-200 hover:text-brand-600">
              <Camera className="size-5" /> Add
            </button>
            <input ref={picker} type="file" accept="image/jpeg,image/png,image/webp" multiple hidden aria-label="Choose photos" onChange={(e) => pick(e.target.files)} />
          </div>
          <p className="mt-2 text-[0.8125rem] text-muted">JPEG, PNG or WebP, up to {MAX_PHOTO_BYTES / 1024 / 1024} MB each. They are uploaded when you save the note.</p>
          {problem && <p className="mt-1 text-sm text-bad">{problem}</p>}
        </div>
      </div>
    </Modal>
  );
}
