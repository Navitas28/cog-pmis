import { Logger } from "@nestjs/common";
import { type ScheduleDocument, scheduleDocumentSchema } from "@pmis/shared";
import { FileConversionError } from "./reader";

/** What people see when the converter cannot be reached, after the job's last retry too (ADR 0025). */
export const CONVERSION_UNAVAILABLE = "Schedule conversion is unavailable; upload MS Project XML.";
const UNEXPECTED = "Schedule conversion returned an unexpected result.";
/** Messages for refusals that come without one. */
const REFUSED: Record<number, string> = {
  413: "The file is larger than the schedule converter accepts.",
  415: "This file type is not supported. Upload MS Project (.mpp, .mpx, .xml) or Primavera P6 (.xer, .xml) files.",
  422: "The file could not be read.",
};

/**
 * A conversion that did not give a schedule document. `retryable` says whether trying again can help: true when the
 * converter is not configured, down, too slow or failing itself (5xx), so an import job retries on its queue's
 * policy; false when it refused the file (415, 422, 413) or answered outside the contract, so the import fails with
 * the message as it is.
 */
export class ScheduleConversionError extends FileConversionError {
  constructor(
    message: string,
    retryable: boolean,
    readonly status?: number,
    readonly code?: string,
  ) {
    super(message, retryable, CONVERSION_UNAVAILABLE, "Schedule conversion is unavailable just now; trying again shortly.");
    this.name = "ScheduleConversionError";
  }
}

/** Whether an error is a conversion failure worth trying again later (an import job rethrows these to retry). */
export const isRetryableConversionError = (e: unknown): e is ScheduleConversionError => e instanceof ScheduleConversionError && e.retryable;

/**
 * The HTTP client of the schedule converter (ADR 0025): `POST {url}/convert?fileName=<name>` with the file's raw bytes
 * answers a ScheduleDocument, checked here against the shared schema before anything reads it; 415 and 422 answer
 * `{ error, message }` with a message for people; 413 is the size cap; `GET {url}/health` answers `{ status: "ok" }`.
 */
export class ScheduleConverterClient {
  private readonly log = new Logger("ScheduleConverter");

  constructor(private readonly config: { url: string | null; timeoutMs: number }) {}

  /** Whether a converter URL is set at all. */
  get configured(): boolean {
    return !!this.config.url;
  }

  /** Converts a schedule file. Throws ScheduleConversionError, never anything else. */
  async convert(bytes: Buffer, fileName: string): Promise<ScheduleDocument> {
    if (!this.config.url) throw new ScheduleConversionError(CONVERSION_UNAVAILABLE, true);
    const url = `${this.config.url}/convert?fileName=${encodeURIComponent(fileName)}`;
    let status: number;
    let text: string;
    try {
      const res = await fetch(url, {
        method: "POST",
        headers: { "content-type": "application/octet-stream", accept: "application/json" },
        body: new Uint8Array(bytes),
        signal: AbortSignal.timeout(this.config.timeoutMs),
      });
      status = res.status;
      text = await res.text();
    } catch (e) {
      const timedOut = (e as Error).name === "TimeoutError" || (e as Error).name === "AbortError";
      this.log.warn(`Conversion of ${fileName} failed: ${timedOut ? "timed out" : (e as Error).message}`);
      throw new ScheduleConversionError(timedOut ? `${CONVERSION_UNAVAILABLE} The file took too long to convert.` : CONVERSION_UNAVAILABLE, true);
    }
    if (status >= 500) {
      this.log.warn(`Conversion of ${fileName} failed with ${status}: ${text.slice(0, 500)}`);
      throw new ScheduleConversionError(CONVERSION_UNAVAILABLE, true, status);
    }
    const body = parseJson(text);
    if (status !== 200) {
      const refusal = body as { error?: unknown; message?: unknown } | null;
      const message = typeof refusal?.message === "string" && refusal.message.trim() ? refusal.message.trim() : (REFUSED[status] ?? UNEXPECTED);
      if (!REFUSED[status]) this.log.warn(`Conversion of ${fileName} answered ${status}: ${text.slice(0, 500)}`);
      throw new ScheduleConversionError(message, false, status, typeof refusal?.error === "string" ? refusal.error : undefined);
    }
    const parsed = scheduleDocumentSchema.safeParse(body);
    if (!parsed.success) {
      this.log.error(`Conversion of ${fileName} broke the schedule document contract: ${parsed.error.issues.slice(0, 5).map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")}`);
      throw new ScheduleConversionError(UNEXPECTED, false, status);
    }
    return parsed.data;
  }

  /** Whether the converter answers its health check. */
  async health(): Promise<boolean> {
    if (!this.config.url) return false;
    try {
      const res = await fetch(`${this.config.url}/health`, { signal: AbortSignal.timeout(Math.min(this.config.timeoutMs, 5000)) });
      return res.ok && (parseJson(await res.text()) as { status?: unknown } | null)?.status === "ok";
    } catch {
      return false;
    }
  }
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}
