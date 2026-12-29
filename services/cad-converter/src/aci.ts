/** AutoCAD colour index to #rrggbb. Index 7 is "white or black, whichever shows": the viewer swaps it by background. */

const BASE: Record<number, string> = {
  1: "#ff0000",
  2: "#ffff00",
  3: "#00ff00",
  4: "#00ffff",
  5: "#0000ff",
  6: "#ff00ff",
  7: "#ffffff",
  8: "#808080",
  9: "#c0c0c0",
};
const GREYS = [51, 91, 132, 173, 214, 255];

const hex = (r: number, g: number, b: number) => `#${[r, g, b].map((v) => Math.round(v).toString(16).padStart(2, "0")).join("")}`;

function hsv(h: number, s: number, v: number): string {
  const c = v * s;
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  const m = v - c;
  const [r, g, b] = h < 60 ? [c, x, 0] : h < 120 ? [x, c, 0] : h < 180 ? [0, c, x] : h < 240 ? [0, x, c] : h < 300 ? [x, 0, c] : [c, 0, x];
  return hex((r + m) * 255, (g + m) * 255, (b + m) * 255);
}

/** The colour of an ACI index from 1 to 255; anything else is white. */
export function aci(n: number): string {
  if (BASE[n]) return BASE[n]!;
  if (n >= 250 && n <= 255) {
    const g = GREYS[n - 250]!;
    return hex(g, g, g);
  }
  if (n >= 10 && n <= 249) {
    const k = n - 10;
    const hue = (Math.floor(k / 10) * 15) % 360;
    const col = k % 10;
    const value = [1, 0.65, 0.5, 0.3, 0.15][Math.floor(col / 2)]!;
    return hsv(hue, col % 2 === 0 ? 1 : 0.5, value);
  }
  return "#ffffff";
}

/** A 24 bit true colour (group 420) to #rrggbb. */
export const trueColor = (v: number) => hex((v >> 16) & 255, (v >> 8) & 255, v & 255);
