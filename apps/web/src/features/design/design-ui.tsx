import { DESIGN_FILE_TYPES, designExtension, designFileProblem, designStatusName, type DesignStatus } from "@pmis/shared";
import { useQueryClient } from "@tanstack/react-query";
import { useCallback } from "react";
import { Badge } from "@/components/ui";
import { api } from "@/lib/api";
import { useLabels } from "@/lib/labels";
import { put } from "@/lib/uploads";
import type { DesignFileDetail } from "./types";

const TONE: Record<DesignStatus, "neutral" | "brand" | "ok" | "bad" | "warn"> = { draft: "neutral", reviewed: "brand", approved: "ok", rejected: "bad", client_rejected: "warn" };

export function DesignStatusBadge({ status }: { status: DesignStatus }) {
  const L = useLabels();
  return <Badge tone={TONE[status]}>{designStatusName(status, L)}</Badge>;
}

export function formatBytes(n: number) {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(0)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

/** `accept` list for the file picker, from the extensions the API takes. */
export const DESIGN_ACCEPT = Object.keys(DESIGN_FILE_TYPES)
  .map((e) => `.${e}`)
  .join(",");

/** The bytes of a version: shown in the browser when it can be, else downloaded. */
export const designContentUrl = (projectId: string, fileId: string, versionId: string, download = false) =>
  `/api/v1/projects/${projectId}/design/files/${fileId}/versions/${versionId}/content${download ? "?download=1" : ""}`;

/** A file the server derived from a version (ADR 0037): the drawing document, its thumbnail or the converted DXF. */
export const designDerivedUrl = (projectId: string, fileId: string, versionId: string, kind: "drawing" | "thumbnail" | "converted_dxf") =>
  `/api/v1/projects/${projectId}/design/files/${fileId}/versions/${versionId}/derived/${kind}`;

/** After a change to design: the lists and the tasks and notifications that follow the files. */
export function useDesignRefresh(projectId: string) {
  const qc = useQueryClient();
  return useCallback(
    () => Promise.all([["design", projectId], ["design-file", projectId], ["tasks"], ["notifications"]].map((queryKey) => qc.invalidateQueries({ queryKey }))),
    [qc, projectId],
  );
}

interface Started {
  fileId: string;
  versionId: string;
  upload: { method: "PUT"; url: string; headers: Record<string, string> };
}

/**
 * Uploads one design file in the three steps of ADR 0035: the API records it and gives a signed link, the browser
 * sends the bytes straight to storage, and the API checks them. `fileId` makes it a new version of that file.
 */
export async function uploadDesignFile(projectId: string, file: File, details: { folderId?: string; fileId?: string; name?: string; fileType?: string | null; note?: string | null }, onProgress?: (fraction: number) => void) {
  const problem = designFileProblem({ fileName: file.name, size: file.size });
  if (problem) throw new Error(problem);
  const base = `/projects/${projectId}/design/files`;
  const { fileId, folderId, ...rest } = details;
  const body = { ...rest, ...(folderId ? { folderId } : {}), file: { fileName: file.name, size: file.size } };
  const started = await api.post<Started>(fileId ? `${base}/${fileId}/versions/uploads` : `${base}/uploads`, body);
  await put(started.upload, file, (n) => onProgress?.(n / (file.size || 1)));
  return api.post<DesignFileDetail>(`${base}/${started.fileId}/versions/${started.versionId}/complete`, {});
}

export const isInline = (fileName: string) => Boolean(DESIGN_FILE_TYPES[designExtension(fileName)]?.inline);
