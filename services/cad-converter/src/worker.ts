import { parentPort, workerData } from "node:worker_threads";
import { derive, Refusal } from "./derive.js";

/** Runs one derivation in its own thread; the parent kills the thread on timeout and caps its heap. */
const { bytes, fileName } = workerData as { bytes: Uint8Array; fileName: string };
derive(bytes, fileName).then(
  (d) => parentPort!.postMessage({ ok: true, drawing: JSON.stringify(d.drawing), thumbnail: d.thumbnail, convertedDxf: d.convertedDxf }),
  (e: unknown) => parentPort!.postMessage({ ok: false, status: e instanceof Refusal ? e.status : 422, message: e instanceof Refusal ? e.message : "This drawing could not be read." }),
);
