import { SNAG_STATUS_NAMES, type SnagPhotoStage, type SnagStatus } from "@pmis/shared";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback } from "react";
import { Badge } from "@/components/ui";
import { api } from "@/lib/api";
import { upload } from "@/lib/uploads";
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
