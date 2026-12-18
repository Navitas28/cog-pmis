import { cadDrawingSchema, type CadDrawing } from "@pmis/shared";

/** What a derivation gives: the drawing document as JSON text, the thumbnail PNG and, for DWG, the converted DXF. */
export interface DerivedBundle {
  drawing: CadDrawing;
  drawingJson: Buffer;
  thumbnail: Buffer;
  convertedDxf?: Buffer;
}

/**
 * A derivation that did not give a bundle. `retryable` says whether trying again can help: true when the converter is
 * not reachable, too slow or failing itself (5xx); false when it refused the file (413, 415, 422) or answered outside
 * the contract, so the version shows the message as it is (ADR 0037).
 */
export class CadConversionError extends Error {
  constructor(
    message: string,
    readonly retryable: boolean,
    readonly status?: number,
  ) {
    super(message);
    this.name = "CadConversionError";
  }
}

/**
 * The port to whatever turns DWG and DXF into the drawing document: the HTTP client of the cad-converter service in
 * production, a fixture in tests. A second implementation (an ODA based service, ADR 0037) would be another adapter.
 */
export abstract class CadConverter {
  /** Whether there is a converter to ask at all. */
  abstract readonly configured: boolean;
  /** Throws CadConversionError, never anything else. */
  abstract derive(bytes: Buffer, fileName: string): Promise<DerivedBundle>;
}

/** Checks a drawing document from any adapter against the shared schema, so nothing unchecked is ever kept. */
export function checkedDrawing(json: Buffer): CadDrawing {
  let parsed: unknown;
  try {
    parsed = JSON.parse(json.toString("utf8"));
  } catch {
    throw new CadConversionError("The drawing converter returned an unexpected result.", false);
  }
  const ok = cadDrawingSchema.safeParse(parsed);
  if (!ok.success) throw new CadConversionError("The drawing converter returned an unexpected result.", false);
  return ok.data;
}
