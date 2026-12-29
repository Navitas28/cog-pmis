/**
 * Colours for a white background (ADR 0038). CAD drawings are made for black: white lines would vanish and yellow
 * would be hard to read, so white becomes near black and light colours are darkened, keeping their hue.
 */
const luminance = (r: number, g: number, b: number) => 0.2126 * r + 0.7152 * g + 0.0722 * b;

/** "#rrggbb" to [r, g, b] bytes, for a white background. */
export function onWhite(hex: string): [number, number, number] {
  const n = parseInt(hex.slice(1), 16);
  let r = (n >> 16) & 255;
  let g = (n >> 8) & 255;
  let b = n & 255;
  if (r > 245 && g > 245 && b > 245) return [34, 34, 34];
  const lum = luminance(r, g, b) / 255;
  const max = 0.55;
  if (lum > max) {
    const k = max / lum;
    r = Math.round(r * k);
    g = Math.round(g * k);
    b = Math.round(b * k);
  }
  return [r, g, b];
}
