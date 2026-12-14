/**
 * The local frame of the 3D space (ADR 0027): metres east and north of the project origin, so the GPU works with small
 * numbers and widths and heights are plain metres.
 *
 * Axes: local [x, y] is [east, north]. In the three.js scene (Y up) a local point [x, y] at height h is [x, h, -y].
 */

/** WGS84 [lon, lat] in degrees. */
export type LonLat = [number, number];
/** Local [east, north] in metres from the origin. */
export type LocalPoint = [number, number];
/** A scene position [x, y, z] in metres: x east, y up, z south. */
export type Vec3 = [number, number, number];
/** The origin of the local frame, as GET /space gives it. */
export interface Origin {
  lon: number;
  lat: number;
}

/** A WGS84 position to local metres east and north of the origin. */
export function toLocal(_origin: Origin, _lonLat: LonLat): LocalPoint {
  throw new Error("not implemented");
}

/** Local metres east and north of the origin back to WGS84. The inverse of toLocal. */
export function toLonLat(_origin: Origin, _local: LocalPoint): LonLat {
  throw new Error("not implemented");
}
