/**
 * How far each road layer lifts when the layers are peeled apart, in metres, by layer key. 0 at factor 0; at factor 1
 * each layer floats a gap above the one below, the bottom layer stays put. Layers are given bottom up.
 */
export function peelOffsets(_layers: string[], _factor: number): Map<string, number> {
  throw new Error("not implemented");
}
