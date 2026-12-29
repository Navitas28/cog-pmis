import { MAX_PHOTO_BYTES, MAX_PHOTOS_PER_UPLOAD, MAX_STATUTORY_DOC_BYTES, type MediaEntityType, PHOTO_MIME_TYPES, STATUTORY_DOC_MIME_TYPES, type StatutoryDocument, type StatutoryDocumentKind } from "@pmis/shared";
import { api } from "./api";

interface UploadSlot {
  mediaId: string;
  method: "PUT";
  url: string;
  headers: Record<string, string>;
}

export interface UploadResult {
  ready: number;
  /** One message per file that did not make it, naming the file. */
  errors: string[];
}

/** Why a picked file cannot be uploaded, or null when it can. Checked before anything is sent. */
export function photoProblem(file: File): string | null {
  if (!(PHOTO_MIME_TYPES as readonly string[]).includes(file.type)) return `${file.name} is not a JPEG, PNG or WebP photo`;
  if (file.size > MAX_PHOTO_BYTES) return `${file.name} is larger than ${MAX_PHOTO_BYTES / 1024 / 1024} MB`;
  if (file.size === 0) return `${file.name} is empty`;
  return null;
}

/** Why a picked statutory document cannot be uploaded (PDF or image, at most 25 MB), or null when it can. */
export function documentProblem(file: File): string | null {
  if (!(STATUTORY_DOC_MIME_TYPES as readonly string[]).includes(file.type)) return `${file.name} is not a PDF, JPEG, PNG or WebP file`;
  if (file.size > MAX_STATUTORY_DOC_BYTES) return `${file.name} is larger than ${MAX_STATUTORY_DOC_BYTES / 1024 / 1024} MB`;
  if (file.size === 0) return `${file.name} is empty`;
  return null;
}

export { MAX_PHOTO_BYTES, MAX_PHOTOS_PER_UPLOAD };

/**
 * Uploads photos straight to object storage (ADR 0008): asks the API for signed links, PUTs each file with progress,
 * then asks the API to check the files and attach them to the records. Three files go up at a time.
 */
export function uploadPhotos(projectId: string, entityType: MediaEntityType, entityIds: string[], files: File[], onProgress?: (fraction: number) => void): Promise<UploadResult> {
  return upload(`/projects/${projectId}/media`, { entityType, entityIds }, files, onProgress);
}

/** The same two steps on a record's own photo endpoints (`<base>/uploads`, `<base>/complete`), such as a snag's. */
export async function upload(base: string, target: Record<string, unknown>, files: File[], onProgress?: (fraction: number) => void): Promise<UploadResult> {
  const { uploads } = await api.post<{ uploads: UploadSlot[] }>(`${base}/uploads`, { ...target, files: files.map((f) => ({ fileName: f.name, size: f.size, contentType: f.type })) });
  const total = files.reduce((s, f) => s + f.size, 0) || 1;
  const sent = new Array<number>(files.length).fill(0);
  const report = () => onProgress?.(sent.reduce((a, b) => a + b, 0) / total);
  const errors: string[] = [];
  const done: string[] = [];
  let next = 0;
  const worker = async () => {
    while (next < files.length) {
      const i = next++;
      try {
        await put(uploads[i]!, files[i]!, (n) => {
          sent[i] = n;
          report();
        });
        sent[i] = files[i]!.size;
        report();
        done.push(uploads[i]!.mediaId);
      } catch {
        errors.push(`${files[i]!.name}: the upload failed, check the connection and try again`);
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(3, files.length) }, worker));
  if (!done.length) return { ready: 0, errors };
  const r = await api.post<{ media: { id: string; status: "ready" | "rejected"; error?: string }[] }>(`${base}/complete`, { mediaIds: done });
  for (const m of r.media) if (m.status === "rejected" && m.error) errors.push(m.error);
  return { ready: r.media.filter((m) => m.status === "ready").length, errors };
}

/** XMLHttpRequest rather than fetch, because fetch cannot report upload progress. */
export function put(slot: Pick<UploadSlot, "method" | "url" | "headers">, file: File, onBytes: (n: number) => void) {
  return new Promise<void>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open(slot.method, slot.url);
    for (const [k, v] of Object.entries(slot.headers)) xhr.setRequestHeader(k, v);
    xhr.upload.onprogress = (e) => onBytes(e.loaded);
    xhr.onload = () => (xhr.status >= 200 && xhr.status < 300 ? resolve() : reject(new Error(`Storage answered ${xhr.status}`)));
    xhr.onerror = () => reject(new Error("Network error"));
    xhr.send(file);
  });
}

/** URL of a stored file. The API answers with a redirect to a short-lived signed link. */
export const mediaUrl = (projectId: string, mediaId: string, variant: "thumb" | "preview" | "original" = "preview") => `/api/v1/projects/${projectId}/media/${mediaId}?variant=${variant}`;

/**
 * Uploads one statutory approval document: asks the API for a signed link, PUTs the file with progress, then asks the
 * API to check it. API refusals (a file that is not what it says it is) reject with the API's message.
 */
export async function uploadStatutoryDocument({
  projectId,
  approvalId,
  file,
  kind,
  replacesId = null,
  referenceNo = null,
  onProgress,
}: {
  projectId: string;
  approvalId: string;
  file: File;
  kind: StatutoryDocumentKind;
  /** The rejected document this one replaces. */
  replacesId?: string | null;
  referenceNo?: string | null;
  onProgress?: (fraction: number) => void;
}): Promise<StatutoryDocument> {
  const base = `/projects/${projectId}/statutory-approvals`;
  const slot = await api.post<{ documentId: string; method: "PUT"; url: string; headers: Record<string, string> }>(`${base}/${approvalId}/documents/uploads`, {
    kind,
    fileName: file.name,
    size: file.size,
    contentType: file.type,
    replacesId,
    referenceNo: referenceNo?.trim() || null,
  });
  try {
    await put({ method: slot.method, url: slot.url, headers: slot.headers }, file, (n) => onProgress?.(n / (file.size || 1)));
  } catch {
    throw new Error(`${file.name}: the upload failed, check the connection and try again`);
  }
  onProgress?.(1);
  return api.post<StatutoryDocument>(`${base}/documents/${slot.documentId}/complete`);
}
