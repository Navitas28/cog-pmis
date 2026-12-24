import { useState, type ReactNode } from "react";

/** Whether this browser can make a WebGL 2 context. Checked once. */
let supported: boolean | null = null;
export function webglAvailable(): boolean {
  if (supported !== null) return supported;
  try {
    const canvas = document.createElement("canvas");
    const gl = canvas.getContext("webgl2");
    supported = !!gl;
    gl?.getExtension("WEBGL_lose_context")?.loseContext();
  } catch {
    supported = false;
  }
  return supported;
}

/** Whether the screen draws WebGL: the browser can, and the address does not force the fallback. */
export function webglShown(): boolean {
  return webglAvailable() && !new URLSearchParams(location.search).has("nowebgl");
}

/**
 * Shows `children` when the browser can draw WebGL, else `fallback` (ADR 0038): the 2D viewer shows a thumbnail and the
 * 3D space its table. A test can force the fallback by adding `?nowebgl` to the address.
 */
export function WebGLGate({ children, fallback }: { children: ReactNode; fallback: ReactNode }) {
  const [ok] = useState(webglShown);
  return <>{ok ? children : fallback}</>;
}
