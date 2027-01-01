import { type DataGapConflict, dataGapConflict } from "@pmis/shared";
import type { QueryClient } from "@tanstack/react-query";

/** Thin fetch wrapper for the PMIS API. Session is an httpOnly cookie, so no token handling here. */
export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
    public body: unknown,
  ) {
    super(message);
  }
}

/** What was wrong with each refused field, when the API's message only says that something was. */
function issueMessages(data: unknown): string {
  const issues = data && typeof data === "object" && "issues" in data && Array.isArray(data.issues) ? (data.issues as { message?: unknown }[]) : [];
  return [...new Set(issues.map((i) => (typeof i?.message === "string" ? i.message : "")).filter(Boolean))].join(". ");
}

/** The API's refusal as an ApiError, with its message when it sent one. */
export function apiError(res: Response, data: unknown): ApiError {
  const sent = data && typeof data === "object" && "message" in data ? String(data.message) : "";
  const msg = (sent === "Invalid input" && issueMessages(data)) || sent || res.statusText;
  return new ApiError(res.status, msg, data);
}

async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  const isForm = body instanceof FormData;
  const res = await fetch(`/api/v1${path}`, {
    method,
    credentials: "same-origin",
    headers: body && !isForm ? { "content-type": "application/json" } : undefined,
    body: body === undefined ? undefined : isForm ? body : JSON.stringify(body),
  });
  if (res.status === 204) return undefined as T;
  const text = await res.text();
  const data = text ? JSON.parse(text) : undefined;
  if (!res.ok) throw apiError(res, data);
  return data as T;
}

/** The gaps of an action the API refused for data gaps (409, code data_gaps, ADR 0026), or null for any other error. */
export function dataGapConflictOf(error: unknown): DataGapConflict | null {
  if (!(error instanceof ApiError) || error.status !== 409) return null;
  const parsed = dataGapConflict.safeParse(error.body);
  return parsed.success ? parsed.data : null;
}

/** Query key prefix of the data gaps of every project and area (features/gaps). */
export const GAPS_KEY = ["gaps"] as const;

/** Refreshes the data gaps on screen after a change that may open or close one. */
export function invalidateGaps(qc: QueryClient): Promise<void> {
  return qc.invalidateQueries({ queryKey: GAPS_KEY });
}

export const api = {
  get: <T>(path: string) => request<T>("GET", path),
  post: <T>(path: string, body?: unknown) => request<T>("POST", path, body),
  patch: <T>(path: string, body?: unknown) => request<T>("PATCH", path, body),
  put: <T>(path: string, body?: unknown) => request<T>("PUT", path, body),
  del: <T>(path: string) => request<T>("DELETE", path),
};

/**
 * Downloads a file the API generates (for example a period report PDF) under the name it suggests. Errors come back
 * as an ApiError with the API's message, so screens can show them instead of a broken download.
 */
export async function downloadFile(path: string, fallbackName: string): Promise<void> {
  const res = await fetch(`/api/v1${path}`, { credentials: "same-origin" });
  if (!res.ok) throw apiError(res, await res.json().catch(() => undefined));
  saveBlob(await res.blob(), /filename="([^"]+)"/.exec(res.headers.get("content-disposition") ?? "")?.[1] ?? fallbackName);
}

/** Saves a file the browser holds under this name. The address is freed later: some browsers still read it after the click. */
export function saveBlob(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
