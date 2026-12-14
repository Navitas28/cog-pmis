import { useEffect, useState } from "react";

/**
 * True from the frame after mount: render the "from" state first, then the "to" state, and a CSS transition between
 * them animates the entry. Remount (a new `key`) to play it again.
 */
export function useEntered(): boolean {
  const [entered, setEntered] = useState(false);
  useEffect(() => {
    let inner = 0;
    const outer = requestAnimationFrame(() => (inner = requestAnimationFrame(() => setEntered(true))));
    return () => {
      cancelAnimationFrame(outer);
      cancelAnimationFrame(inner);
    };
  }, []);
  return entered;
}

/**
 * Keeps something mounted while it animates out. `mounted`: render it; `shown`: the visible state for the transition.
 * Opening mounts it hidden and shows it a frame later; closing hides it and unmounts after `ms`.
 */
export function usePresence(open: boolean, ms: number): { mounted: boolean; shown: boolean } {
  const [mounted, setMounted] = useState(open);
  const [shown, setShown] = useState(false);
  // Adjusted while rendering, so opening mounts and closing hides in the same render.
  if (open && !mounted) setMounted(true);
  if (!open && shown) setShown(false);
  useEffect(() => {
    if (open) {
      let inner = 0;
      const outer = requestAnimationFrame(() => (inner = requestAnimationFrame(() => setShown(true))));
      return () => {
        cancelAnimationFrame(outer);
        cancelAnimationFrame(inner);
      };
    }
    const t = setTimeout(() => setMounted(false), ms);
    return () => clearTimeout(t);
  }, [open, ms]);
  return { mounted, shown };
}

/** The item `step` places along a list from `current`, wrapping round: arrow keys in a tab list or radio group. */
export function stepIn<T>(list: readonly T[], current: T, step: number): T {
  return list[(list.indexOf(current) + step + list.length) % list.length]!;
}
