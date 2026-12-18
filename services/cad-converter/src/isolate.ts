import { Worker } from "node:worker_threads";

export interface WorkerResult {
  ok: boolean;
  status?: number;
  message?: string;
  drawing?: string;
  thumbnail?: Uint8Array;
  convertedDxf?: string;
}

/** A job the worker file could not finish: out of time or memory, or crashed. The server answers 422 with `message`. */
export class IsolationError extends Error {}

/**
 * Runs the worker file once with `data`, and gives its one message. A hostile or huge file can loop for ever or eat
 * memory; the thread is stopped after `timeoutMs` and limited to `maxHeapMb`, so it can only ever stop itself.
 */
export function runIsolated(file: string | URL, data: unknown, opts: { timeoutMs: number; maxHeapMb: number }): Promise<WorkerResult> {
  return new Promise((resolve, reject) => {
    const w = new Worker(file, { workerData: data, resourceLimits: { maxOldGenerationSizeMb: opts.maxHeapMb, maxYoungGenerationSizeMb: 64 } });
    let done = false;
    const end = (fn: () => void) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      void w.terminate();
      fn();
    };
    const timer = setTimeout(() => end(() => reject(new IsolationError("This drawing took too long to read."))), opts.timeoutMs);
    w.once("message", (m: WorkerResult) => end(() => resolve(m)));
    w.once("error", (e: Error & { code?: string }) =>
      end(() => reject(new IsolationError(e.code === "ERR_WORKER_OUT_OF_MEMORY" ? "This drawing is too large to read." : "This drawing could not be read."))),
    );
    w.once("exit", () => end(() => reject(new IsolationError("This drawing could not be read."))));
  });
}
