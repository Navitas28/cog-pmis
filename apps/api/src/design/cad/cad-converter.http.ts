import { Logger } from "@nestjs/common";
import { CAD_LIMITS } from "@pmis/shared";
import { unzipSync } from "fflate";
import { CadConversionError, CadConverter, checkedDrawing, type DerivedBundle } from "./cad-converter.port";

const UNAVAILABLE = "The drawing preview is not available right now.";
const REFUSED: Record<number, string> = {
  413: "The file is larger than the drawing converter accepts.",
  415: "This is not a DWG or DXF drawing.",
  422: "This drawing could not be read.",
};

/**
 * The HTTP client of the cad-converter service (ADR 0037): `POST {url}/derive?fileName=<name>` with the raw file
 * answers a zip of drawing.v1.json, thumbnail.png and, for DWG, converted.dxf. 413, 415 and 422 answer
 * `{ error, message }` with a message for people and are not retried; anything else that is not 200 is.
 */
export class HttpCadConverter extends CadConverter {
  private readonly log = new Logger("CadConverter");

  constructor(private readonly config: { url: string | null; timeoutMs: number }) {
    super();
  }

  get configured() {
    return !!this.config.url;
  }

  async derive(bytes: Buffer, fileName: string): Promise<DerivedBundle> {
    if (!this.config.url) throw new CadConversionError(UNAVAILABLE, true);
    let status: number;
    let body: Buffer;
    try {
      const res = await fetch(`${this.config.url}/derive?fileName=${encodeURIComponent(fileName)}`, {
        method: "POST",
        headers: { "content-type": "application/octet-stream" },
        body: new Uint8Array(bytes),
        signal: AbortSignal.timeout(this.config.timeoutMs),
      });
      status = res.status;
      body = Buffer.from(await res.arrayBuffer());
    } catch (e) {
      const timedOut = (e as Error).name === "TimeoutError" || (e as Error).name === "AbortError";
      this.log.warn(`Deriving ${fileName} failed: ${timedOut ? "timed out" : (e as Error).message}`);
      throw new CadConversionError(timedOut ? `${UNAVAILABLE} The drawing took too long.` : UNAVAILABLE, true);
    }
    if (status >= 500) {
      this.log.warn(`Deriving ${fileName} failed with ${status}: ${body.toString("utf8", 0, 500)}`);
      throw new CadConversionError(UNAVAILABLE, true, status);
    }
    if (status !== 200) {
      let message: string | undefined;
      try {
        const m = (JSON.parse(body.toString("utf8")) as { message?: unknown }).message;
        if (typeof m === "string" && m.trim()) message = m.trim();
      } catch {
        // Not JSON: use the standard message.
      }
      throw new CadConversionError(message ?? REFUSED[status] ?? "The drawing converter returned an unexpected result.", false, status);
    }
    let files: Record<string, Uint8Array>;
    try {
      files = unzipSync(new Uint8Array(body));
    } catch {
      throw new CadConversionError("The drawing converter returned an unexpected result.", false, status);
    }
    const drawingJson = files["drawing.v1.json"];
    const thumbnail = files["thumbnail.png"];
    if (!drawingJson || !thumbnail) throw new CadConversionError("The drawing converter returned an unexpected result.", false, status);
    if ((files["converted.dxf"]?.byteLength ?? 0) > CAD_LIMITS.dxfBytes) throw new CadConversionError("This drawing is too large once converted. Split it into several files.", false, status);
    const drawingBuf = Buffer.from(drawingJson);
    return {
      drawing: checkedDrawing(drawingBuf),
      drawingJson: drawingBuf,
      thumbnail: Buffer.from(thumbnail),
      ...(files["converted.dxf"] ? { convertedDxf: Buffer.from(files["converted.dxf"]) } : {}),
    };
  }
}
