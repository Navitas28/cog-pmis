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

/** How often the memory of the process is looked at while a job runs. */
const WATCH_MS = 100;

/**
 * Runs the worker file once with `data`, and gives its one message. A hostile or huge file can loop for ever or eat
 * memory, so the thread is stopped after `timeoutMs`. `maxHeapMb` limits its V8 heap only: the DWG reader is
 * WebAssembly, whose memory lies outside it. `maxRssMb` covers that, by stopping the thread when the whole process
 * grows past it. It is a watch, not a limit of the operating system, so leave room below the container's own.
 */
export function runIsolated(file: string | URL, data: unknown, opts: { timeoutMs: number; maxHeapMb: number; maxRssMb?: number }): Promise<WorkerResult> {
  return new Promise((resolve, reject) => {
    const w = new Worker(file, { workerData: data, resourceLimits: { maxOldGenerationSizeMb: opts.maxHeapMb, maxYoungGenerationSizeMb: 64 } });
    let done = false;
    const end = (fn: () => void) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      clearInterval(watch);
      void w.terminate();
      fn();
    };
    const timer = setTimeout(() => end(() => reject(new IsolationError("This drawing took too long to read."))), opts.timeoutMs);
    const watch = setInterval(() => {
      if (opts.maxRssMb && process.memoryUsage.rss() > opts.maxRssMb * 1024 * 1024) end(() => reject(new IsolationError("This drawing is too large to read.")));
    }, WATCH_MS);
    w.once("message", (m: WorkerResult) => end(() => resolve(m)));
    w.once("error", (e: Error & { code?: string }) =>
      end(() => reject(new IsolationError(e.code === "ERR_WORKER_OUT_OF_MEMORY" ? "This drawing is too large to read." : "This drawing could not be read."))),
    );
    w.once("exit", () => end(() => reject(new IsolationError("This drawing could not be read."))));
  });
}
