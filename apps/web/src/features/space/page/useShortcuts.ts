import { useEffect, useRef } from "react";

/** A key of the 3D space and what it does; `key` is KeyboardEvent.key, matched without case. */
export type ShortcutMap = Partial<Record<string, () => void>>;

/** True when a key belongs to whatever has focus or to a dialog over the page, not to the 3D space. */
function belongsElsewhere(e: KeyboardEvent): boolean {
  if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey) return true;
  const t = e.target as HTMLElement | null;
  if (t?.closest("input, textarea, select, [contenteditable=''], [contenteditable='true'], [role='dialog']")) return true;
  // Space and Enter press a focused button or row; arrows move inside a focused slider, radio group, tab list or table.
  if ((e.key === " " || e.key === "Enter") && t?.closest("button, a, [role='button'], [role='slider'], tr[tabindex]")) return true;
  if (e.key.startsWith("Arrow") && t?.closest("[role='slider'], [role='radiogroup'], [role='tablist'], table")) return true;
  // A modal or drawer is open over the page: its own keys (Esc closes it) win.
  return document.querySelector("[role='dialog'][aria-modal='true']") !== null;
}

/**
 * The keyboard of the 3D space, on the window while the page is shown. Keys typed into a field, a focused control's
 * own keys, and keys while a dialog is open are left alone.
 */
export function useShortcuts(map: ShortcutMap): void {
  const ref = useRef(map);
  useEffect(() => {
    ref.current = map;
  });
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.repeat && e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
      if (belongsElsewhere(e)) return;
      const action = ref.current[e.key.length === 1 ? e.key.toLowerCase() : e.key];
      if (!action) return;
      e.preventDefault();
      action();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
}
