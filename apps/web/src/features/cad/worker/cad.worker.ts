/// <reference lib="webworker" />
/**
 * Fetches the drawing document, inflates it, checks its version and builds the GPU arrays, off the main thread
 * (ADR 0038). The browser never sees DWG or DXF, only our own document.
 */
// Types only from the shared package: a value import would bundle all of it (and zod) into the worker.
import type { CadBox, CadDrawing } from "@pmis/shared";
import { buildBatches, clipDrawing, metaOf, type CadMeta, type LayerBatch } from "../drawing/build";

export type WorkerIn = { url: string; clip: CadBox | null };
export type WorkerOut =
  | { kind: "progress"; text: string }
  | { kind: "ready"; meta: CadMeta; batches: LayerBatch[] }
  | { kind: "failed"; message: string };

const post = (m: WorkerOut, transfer: Transferable[] = []) => (self as unknown as Worker).postMessage(m, transfer);

self.onmessage = async (e: MessageEvent<WorkerIn>) => {
  try {
    post({ kind: "progress", text: "Loading the drawing" });
    const res = await fetch(e.data.url, { credentials: "include" });
    if (!res.ok || !res.body) throw new Error(`The drawing could not be loaded (${res.status})`);
    post({ kind: "progress", text: "Reading the drawing" });
    const text = await new Response(res.body.pipeThrough(new DecompressionStream("gzip"))).text();
    const d = clipDrawing(JSON.parse(text) as CadDrawing, e.data.clip);
    if (d.version !== 1) throw new Error("This drawing was made by a newer version of the converter");
    post({ kind: "progress", text: "Preparing" });
    const batches = buildBatches(d);
    const transfer: Transferable[] = [];
    for (const b of batches) transfer.push(b.linePositions.buffer, b.lineColors.buffer, b.fillPositions.buffer, b.fillIndices.buffer, b.fillColors.buffer);
    post({ kind: "ready", meta: metaOf(d), batches }, transfer);
  } catch (err) {
    post({ kind: "failed", message: err instanceof Error ? err.message : "The drawing could not be shown" });
  }
};
