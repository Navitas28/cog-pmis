/**
 * One derivation: the bytes of a DWG or DXF in, the drawing document, its thumbnail and (for DWG) the converted DXF
 * out. Pure and stateless; the server runs it in a worker thread with a time and memory cap (isolate.ts).
 */
import { CAD_LIMITS, cadDrawingSchema, type CadDrawing } from "@pmis/shared";
import { normalise } from "./normalise.js";
import { thumbnail } from "./thumbnail.js";
import { DxfError } from "./dxf.js";

export const CONVERTER_NAME = "cad-converter 2 (libredwg-web)";

/** The file refused with a message for people; `status` is the HTTP answer the server gives. */
export class Refusal extends Error {
  constructor(
    readonly status: 413 | 415 | 422,
    message: string,
  ) {
    super(message);
  }
}

export interface Derived {
  drawing: CadDrawing;
  thumbnail: Uint8Array;
  /** Present for DWG input. */
  convertedDxf?: string;
}

/** DWG files start with the release code, for example AC1018. */
export function sniff(bytes: Uint8Array): "dwg" | "dxf" | null {
  const head = Buffer.from(bytes.subarray(0, 6)).toString("latin1");
  if (/^AC10\d\d$/.test(head) || /^AC1[0-9][0-9A-Z]{2}$/.test(head)) return "dwg";
  const first = Buffer.from(bytes.subarray(0, 512)).toString("latin1");
  // Comments (group code 999) may come before the first section: LibreDWG writes one.
  if (/^\s*(?:999\r?\n[^\n]*\n\s*)*0\s*\r?\n\s*SECTION\s*\r?\n/.test(first) || first.startsWith("AutoCAD Binary DXF")) return "dxf";
  return null;
}

let libredwg: Promise<import("@mlightcad/libredwg-web").LibreDwg> | null = null;
async function dwgLib() {
  libredwg ??= (async () => {
    const { LibreDwg } = await import("@mlightcad/libredwg-web");
    const { fileURLToPath } = await import("node:url");
    const { dirname, join } = await import("node:path");
    // dist/libredwg-web.js sits beside the wasm folder.
    const entry = fileURLToPath(import.meta.resolve("@mlightcad/libredwg-web"));
    const wasmDir = join(dirname(entry), "..", "wasm");
    return LibreDwg.create(wasmDir);
  })();
  return libredwg;
}

export async function derive(bytes: Uint8Array, fileName: string): Promise<Derived> {
  if (bytes.byteLength > CAD_LIMITS.inputBytes) throw new Refusal(413, "The file is larger than the drawing converter accepts (100 MB).");
  const kind = sniff(bytes);
  if (!kind) throw new Refusal(415, "This is not a DWG or DXF drawing.");
  let dxf: string;
  let release: string | null = null;
  if (kind === "dwg") {
    release = Buffer.from(bytes.subarray(0, 6)).toString("latin1");
    try {
      const lib = await dwgLib();
      const ab = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
      const out = lib.dwg_write_dxf(ab) as unknown;
      dxf = typeof out === "string" ? out : Buffer.from(out as Uint8Array).toString("utf8");
    } catch {
      throw new Refusal(422, "This DWG file could not be read. Open it in a CAD app and save it as DWG or DXF again.");
    }
    if (Buffer.byteLength(dxf) > CAD_LIMITS.dxfBytes) throw new Refusal(422, "This drawing is too large once converted. Split it into several files.");
  } else dxf = Buffer.from(bytes).toString("utf8");
  let drawing: CadDrawing;
  try {
    drawing = normalise({ text: dxf, fileName, format: kind, release, converter: CONVERTER_NAME });
  } catch (e) {
    if (e instanceof DxfError) throw new Refusal(422, e.message);
    throw new Refusal(422, "This drawing could not be read.");
  }
  const checked = cadDrawingSchema.safeParse(drawing);
  if (!checked.success) throw new Refusal(422, "This drawing could not be read.");
  return { drawing, thumbnail: await thumbnail(drawing), ...(kind === "dwg" ? { convertedDxf: dxf } : {}) };
}
