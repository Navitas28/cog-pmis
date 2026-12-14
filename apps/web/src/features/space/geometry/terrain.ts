/**
 * Heights in metres from a Terrarium-encoded tile (the elevation tiles MapView uses): height = R * 256 + G + B / 256
 * - 32768, row by row from the top-left texel.
 */
export function decodeTerrarium(_rgba: Uint8ClampedArray, _width: number, _height: number): Float32Array {
  throw new Error("not implemented");
}
