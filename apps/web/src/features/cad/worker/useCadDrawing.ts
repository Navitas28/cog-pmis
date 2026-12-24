import { useCallback, useSyncExternalStore } from "react";
import type { CadBox } from "@pmis/shared";
import type { CadMeta, LayerBatch } from "../drawing/build";
import { disposeGeometry } from "../render/geometry-cache";
import type { WorkerIn, WorkerOut } from "./cad.worker";

export type CadDrawingState =
  | { status: "loading"; progress: string }
  | { status: "ready"; meta: CadMeta; batches: LayerBatch[] }
  | { status: "failed"; message: string };

const LOADING: CadDrawingState = { status: "loading", progress: "Loading the drawing" };

interface Entry {
  state: CadDrawingState;
  listeners: Set<() => void>;
  refs: number;
  worker: Worker;
}

/**
 * One worker and one decoded drawing per address (and clip), shared by every screen that shows it: the 3D space draws
 * the same typical plan on nine levels with one load. The worker stops when the last user goes.
 */
const entries = new Map<string, Entry>();

const keyOf = (url: string, clip: CadBox | null | undefined) => `${url}|${clip ? clip.join(",") : ""}`;

function acquire(key: string, url: string, clip: CadBox | null | undefined): Entry {
  let e = entries.get(key);
  if (!e) {
    const worker = new Worker(new URL("./cad.worker.ts", import.meta.url), { type: "module" });
    const entry: Entry = { state: LOADING, listeners: new Set(), refs: 0, worker };
    const set = (state: CadDrawingState) => {
      entry.state = state;
      entry.listeners.forEach((l) => l());
    };
    worker.onmessage = (ev: MessageEvent<WorkerOut>) => {
      const m = ev.data;
      if (m.kind === "progress") set({ status: "loading", progress: m.text });
      else if (m.kind === "ready") set({ status: "ready", meta: m.meta, batches: m.batches });
      else set({ status: "failed", message: m.message });
    };
    worker.onerror = () => set({ status: "failed", message: "The drawing could not be shown" });
    worker.postMessage({ url, clip: clip ?? null } satisfies WorkerIn);
    entries.set(key, entry);
    e = entry;
  }
  e.refs++;
  return e;
}

function release(key: string) {
  const e = entries.get(key);
  if (!e || --e.refs > 0) return;
  e.worker.terminate();
  if (e.state.status === "ready") disposeGeometry(e.state.batches);
  entries.delete(key);
}

/** Loads one drawing document in a worker; `clip` keeps only the part of a sheet inside that box. A new address starts afresh. */
export function useCadDrawing(url: string, clip?: CadBox | null): CadDrawingState {
  const key = keyOf(url, clip);
  const subscribe = useCallback(
    (onChange: () => void) => {
      const e = acquire(key, url, clip);
      e.listeners.add(onChange);
      onChange();
      return () => {
        e.listeners.delete(onChange);
        release(key);
      };
    },
    // `clip` is a new array on every render; its text is in `key`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [key, url],
  );
  return useSyncExternalStore(
    subscribe,
    () => entries.get(key)?.state ?? LOADING,
    () => LOADING,
  );
}
