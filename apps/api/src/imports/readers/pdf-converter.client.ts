import { Logger } from "@nestjs/common";
import { z } from "zod";
import type { DerivedTable } from "./table-json.reader";
import { FileConversionError } from "./reader";

/** What people see when the converter cannot be reached, after the job's last retry too. */
export const PDF_UNAVAILABLE = "PDF reading is unavailable; upload the Excel file.";
const UNEXPECTED = "PDF reading returned an unexpected result.";

const result = z.object({ tables: z.array(z.object({ name: z.string().min(1).max(200), rows: z.array(z.array(z.string().nullable())), warnings: z.array(z.string().max(500)).optional() })).min(1) });
const refusal = z.object({ message: z.string().trim().min(1).max(500) });

const unavailable = () => new FileConversionError(PDF_UNAVAILABLE, true, PDF_UNAVAILABLE, "PDF reading is unavailable just now; trying again shortly.");

/**
 * The HTTP client of the PDF converter (ADR 0044, services/pdf-converter): `POST {url}/convert` with the bytes of a
 * PDF or a photo answers the rows of its BoQ tables, and what to check in a scan; 413 and 422 answer `{ error, message }` with a message for people.
 */
export class PdfConverterClient {
  private readonly log = new Logger("PdfConverter");

  constructor(private readonly config: { url: string | null; timeoutMs: number }) {}

  /** The BoQ tables of a PDF or a photo. Throws FileConversionError, never anything else. */
  async convert(bytes: Buffer): Promise<DerivedTable[]> {
    if (!this.config.url) throw unavailable();
    let status: number;
    let body: unknown;
    try {
      const res = await fetch(`${this.config.url}/convert`, {
        method: "POST",
        headers: { "content-type": "application/octet-stream", accept: "application/json" },
        body: new Uint8Array(bytes),
        signal: AbortSignal.timeout(this.config.timeoutMs),
      });
      status = res.status;
      body = await res.json().catch(() => null);
    } catch (e) {
      this.log.warn(`Reading a PDF failed: ${(e as Error).message}`);
      throw unavailable();
    }
    if (status === 413 || status === 422) throw new FileConversionError(refusal.safeParse(body).data?.message ?? "This file could not be read.", false);
    if (status !== 200) {
      this.log.warn(`Reading a PDF answered ${status}`);
      throw unavailable();
    }
    const parsed = result.safeParse(body);
    if (!parsed.success) {
      this.log.error(`The PDF converter broke its contract: ${parsed.error.issues.slice(0, 3).map((i) => i.path.join(".")).join(", ")}`);
      throw new FileConversionError(UNEXPECTED, false);
    }
    return parsed.data.tables;
  }
}
