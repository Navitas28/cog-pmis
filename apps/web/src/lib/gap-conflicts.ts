import type { DataGapConflict } from "@pmis/shared";

/**
 * The change refused for data gaps that is on screen (ADR 0026). The query client publishes every such refusal; the
 * gap conflict dialog (features/gaps) shows its gaps with fix links. The toast skips the same refusal's plain message,
 * which each mutation still sends it, so the person reads the gaps once.
 */
export function createGapConflictStore() {
  let shown: DataGapConflict | null = null;
  const listeners = new Set<() => void>();
  const set = (next: DataGapConflict | null) => {
    shown = next;
    listeners.forEach((l) => l());
  };
  return {
    publish: (conflict: DataGapConflict) => set(conflict),
    dismiss: () => set(null),
    current: () => shown,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    covers: (text: string) => shown?.message === text,
  };
}

export const gapConflicts = createGapConflictStore();
