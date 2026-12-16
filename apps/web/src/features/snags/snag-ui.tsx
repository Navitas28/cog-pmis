import { SNAG_STATUS_NAMES, type SnagPhotoStage, type SnagStatus } from "@pmis/shared";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Camera, X } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Badge } from "@/components/ui";
import { api } from "@/lib/api";
import { MAX_PHOTOS_PER_UPLOAD, photoProblem, upload } from "@/lib/uploads";
import type { SnagOptions } from "./types";

const TONE: Record<SnagStatus, "bad" | "warn" | "ok"> = { open: "bad", resolved: "warn", closed: "ok" };

export function SnagStatusBadge({ status, overdue }: { status: SnagStatus; overdue?: boolean }) {
  return (
    <span className="inline-flex flex-wrap items-center gap-1.5">
      <Badge tone={TONE[status]}>{SNAG_STATUS_NAMES[status]}</Badge>
      {overdue && <Badge tone="bad">Overdue</Badge>}
    </span>
  );
}

export const snagPhotoUrl = (projectId: string, snagId: string, mediaId: string, variant: "thumb" | "preview" | "original" = "preview") =>
  `/api/v1/projects/${projectId}/snags/${snagId}/photos/${mediaId}?variant=${variant}`;

export const uploadSnagPhotos = (projectId: string, snagId: string, stage: SnagPhotoStage, files: File[]) => upload(`/projects/${projectId}/snags/${snagId}/photos`, { stage }, files);

export function useSnagOptions(projectId: string, enabled = true) {
  return useQuery({ queryKey: ["snag-options", projectId], queryFn: () => api.get<SnagOptions>(`/projects/${projectId}/snags/options`), enabled });
}

/** After a change to a snag: its lists, and the tasks and notifications that follow it. */
export function useSnagRefresh(projectId: string) {
  const qc = useQueryClient();
  return useCallback(
    () => Promise.all([["snags", projectId], ["snag", projectId], ["tasks"], ["notifications"]].map((queryKey) => qc.invalidateQueries({ queryKey }))),
    [qc, projectId],
  );
}

/** Photos picked but not yet sent, with the camera on a phone. Refused files are said at once. */
export function PhotoPicker({ files, onChange, label = "Add photos" }: { files: File[]; onChange: (files: File[]) => void; label?: string }) {
  const [problem, setProblem] = useState<string | null>(null);
  const previews = useMemo(() => files.map((f) => URL.createObjectURL(f)), [files]);
  useEffect(() => () => previews.forEach((u) => URL.revokeObjectURL(u)), [previews]);
  return (
    <div>
      <div className="flex flex-wrap items-center gap-2">
        {files.map((f, i) => (
          <span key={`${f.name}-${i}`} className="relative">
            <img src={previews[i]} alt={f.name} className="size-16 rounded-lg border border-line object-cover" />
            <button
              type="button"
              aria-label={`Remove ${f.name}`}
              onClick={() => onChange(files.filter((_, n) => n !== i))}
              className="absolute -right-1.5 -top-1.5 grid size-5 place-items-center rounded-full border border-line bg-white text-muted hover:text-ink"
            >
              <X className="size-3" />
            </button>
          </span>
        ))}
        {files.length < MAX_PHOTOS_PER_UPLOAD && (
          <label className="grid size-16 cursor-pointer place-items-center rounded-lg border border-dashed border-brand-200 text-brand-600 hover:bg-brand-50 focus-within:outline-2 focus-within:outline-brand-500">
            <Camera className="size-5" />
            <input
              type="file"
              accept="image/jpeg,image/png,image/webp"
              multiple
              className="sr-only"
              aria-label={label}
              onChange={(e) => {
                const picked = [...(e.target.files ?? [])];
                e.target.value = "";
                setProblem(picked.map(photoProblem).find(Boolean) ?? null);
                onChange([...files, ...picked.filter((f) => !photoProblem(f))].slice(0, MAX_PHOTOS_PER_UPLOAD));
              }}
            />
          </label>
        )}
      </div>
      {problem && <p className="mt-1 text-[0.8125rem] text-bad">{problem}</p>}
    </div>
  );
}
