/**
 * The cad-converter service (ADR 0037): stateless HTTP.
 *   POST /derive?fileName=<name>   body: the raw DWG or DXF   ->  200 a zip with drawing.v1.json, thumbnail.png and,
 *                                  for DWG, converted.dxf; 413 too large; 415 not a drawing; 422 unreadable.
 *   GET  /health                   ->  { "status": "ok" }
 * Refusals answer { error, message } with a message for people. Nothing is kept and no other server is called.
 */
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { zipSync, strToU8 } from "fflate";
import { CAD_LIMITS } from "@pmis/shared";
import { IsolationError, runIsolated } from "./isolate.js";

const PORT = Number(process.env.PORT ?? 9096);
const TIMEOUT_MS = Number(process.env.TIMEOUT_SECONDS ?? 120) * 1000;
const MAX_HEAP_MB = Number(process.env.MAX_HEAP_MB ?? 1536);
/** The most the whole process may hold while a job runs; keep it under the container's memory limit. */
const MAX_RSS_MB = Number(process.env.MAX_RSS_MB ?? 1792);
// One at a time: the memory watch measures the whole process, and two large drawings do not fit a 2 GB container.
const MAX_CONCURRENT = Number(process.env.MAX_CONCURRENT ?? 1);
const WORKER = new URL("./worker.js", import.meta.url);

let running = 0;
const waiting: (() => void)[] = [];
async function slot<T>(fn: () => Promise<T>): Promise<T> {
  if (running >= MAX_CONCURRENT) await new Promise<void>((r) => waiting.push(r));
  running++;
  try {
    return await fn();
  } finally {
    running--;
    waiting.shift()?.();
  }
}

function send(res: ServerResponse, status: number, body: string | Uint8Array, type = "application/json") {
  res.writeHead(status, { "content-type": type, "content-length": Buffer.byteLength(body) });
  res.end(body);
}
const refuse = (res: ServerResponse, status: number, error: string, message: string) => send(res, status, JSON.stringify({ error, message }));

async function readBody(req: IncomingMessage): Promise<Buffer | null> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const c of req) {
    size += (c as Buffer).length;
    if (size > CAD_LIMITS.inputBytes) return null;
    chunks.push(c as Buffer);
  }
  return Buffer.concat(chunks);
}

export const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url ?? "/", "http://x");
    if (req.method === "GET" && url.pathname === "/health") return send(res, 200, JSON.stringify({ status: "ok" }));
    if (req.method !== "POST" || url.pathname !== "/derive") return refuse(res, 404, "not_found", "Not found.");
    const fileName = (url.searchParams.get("fileName") ?? "drawing").slice(0, 200);
    const body = await readBody(req);
    if (!body) return refuse(res, 413, "too_large", "The file is larger than the drawing converter accepts (100 MB).");
    const out = await slot(() => runIsolated(WORKER, { bytes: new Uint8Array(body), fileName }, { timeoutMs: TIMEOUT_MS, maxHeapMb: MAX_HEAP_MB, maxRssMb: MAX_RSS_MB }));
    if (!out.ok) return refuse(res, out.status ?? 422, out.status === 415 ? "unsupported" : out.status === 413 ? "too_large" : "unreadable", out.message ?? "This drawing could not be read.");
    if (Buffer.byteLength(out.drawing!) > CAD_LIMITS.drawingBytes) return refuse(res, 422, "too_complex", "This drawing is too detailed to show. Split it into several files.");
    const files: Record<string, Uint8Array> = { "drawing.v1.json": strToU8(out.drawing!), "thumbnail.png": out.thumbnail! };
    if (out.convertedDxf) files["converted.dxf"] = strToU8(out.convertedDxf);
    send(res, 200, zipSync(files, { level: 1 }), "application/zip");
  } catch (e) {
    if (e instanceof IsolationError) return refuse(res, 422, "unreadable", e.message);
    console.error("derive failed", e);
    refuse(res, 500, "internal", "The drawing converter failed.");
  }
});

// Only listen when run as the service, not when a test imports the module.
if (process.argv[1] && /server\.js$/.test(process.argv[1])) {
  server.listen(PORT, "0.0.0.0", () => console.log(`cad-converter listening on ${PORT}`));
}
