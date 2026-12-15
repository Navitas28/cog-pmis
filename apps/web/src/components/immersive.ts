import { useSyncExternalStore } from "react";

/**
 * Immersive mode: a screen (the 3D space) asks the app shell to hide its sidebar so the screen fills the window.
 * A tiny shared store rather than a context, so the shell and the screen need not share a provider.
 */
let immersive = false;
const listeners = new Set<() => void>();

export function setImmersive(on: boolean): void {
  if (immersive === on) return;
  immersive = on;
  for (const l of listeners) l();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

/** True while a screen is immersive: the shell hides its chrome. */
export function useImmersive(): boolean {
  const get = () => immersive;
  // The same value on a server render (component tests render the shell to HTML).
  return useSyncExternalStore(subscribe, get, get);
}
