/**
 * Heights in metres from a Terrarium-encoded tile (the elevation tiles MapView uses): height = R * 256 + G + B / 256
 * - 32768, row by row from the top-left texel.
 */
export function decodeTerrarium(rgba: Uint8ClampedArray, width: number, height: number): Float32Array {
  const count = width * height;
  const heights = new Float32Array(count);
  for (let i = 0, p = 0; i < count; i++, p += 4) heights[i] = rgba[p]! * 256 + rgba[p + 1]! + rgba[p + 2]! / 256 - 32768;
  return heights;
}
