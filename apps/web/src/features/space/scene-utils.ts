/** Small pieces the 3D space scene and its overlays share. */

/** The soft drop shadow of controls floating over the canvas. */
export const FLOATING_SHADOW = "shadow-[0_1px_2px_rgba(31,36,48,0.06),0_6px_20px_-6px_rgba(31,36,48,0.18)]";

/**
 * A critically damped spring towards a target (Game Programming Gems 4, 1.10), the ease of every motion here.
 * Returns whether it is still moving; it snaps once close, so the on-demand canvas can stop rendering.
 */
export function smoothDamp(state: { value: number; velocity: number }, target: number, smoothTime: number, delta: number): boolean {
  const dt = Math.min(delta, 0.1);
  const omega = 2 / smoothTime;
  const x = omega * dt;
  const exp = 1 / (1 + x + 0.48 * x * x + 0.235 * x * x * x);
  const change = state.value - target;
  const temp = (state.velocity + omega * change) * dt;
  state.velocity = (state.velocity - omega * temp) * exp;
  state.value = target + (change + temp) * exp;
  if (Math.abs(state.value - target) < 1e-4 && Math.abs(state.velocity) < 1e-3) {
    state.value = target;
    state.velocity = 0;
    return false;
  }
  return true;
}
