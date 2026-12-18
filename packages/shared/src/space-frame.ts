/**
 * The local frame of the 3D space (ADR 0027): metres east and north of the project origin, so the GPU works with small
 * numbers and widths and heights are plain metres.
 *
 * Axes: local [x, y] is [east, north]. In the three.js scene (Y up) a local point [x, y] at height h is [x, h, -y].
 *
 * The frame is the WGS84 east-north-up tangent plane at the origin (positions on the ellipsoid, height 0, projected
 * onto the plane): distances on it are true to about 3 cm at 20 km (the plane shortens a distance d by d^3 / 6R^2).
 * Height above the plane (the Earth's curvature drop) is left out; the scene is flat.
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

const A = 6_378_137;
const F = 1 / 298.257223563;
const E2 = F * (2 - F);
const RAD = Math.PI / 180;
/** Newton steps of toLonLat: two reach a millimetre within 20 km, the rest cover high latitudes and longer reaches. */
const INVERSE_STEPS = 6;
/** Metres: toLonLat stops once toLocal of its answer is this close to the point asked for. */
const INVERSE_TOLERANCE_M = 1e-5;

/** Earth-centred, Earth-fixed position of a point on the ellipsoid. */
function ecef(lonDeg: number, latDeg: number): [number, number, number] {
  const lon = lonDeg * RAD;
  const lat = latDeg * RAD;
  const sinLat = Math.sin(lat);
  const n = A / Math.sqrt(1 - E2 * sinLat * sinLat);
  return [n * Math.cos(lat) * Math.cos(lon), n * Math.cos(lat) * Math.sin(lon), n * (1 - E2) * sinLat];
}

/** A WGS84 position to local metres east and north of the origin. */
export function toLocal(origin: Origin, lonLat: LonLat): LocalPoint {
  const [x0, y0, z0] = ecef(origin.lon, origin.lat);
  const [x, y, z] = ecef(lonLat[0], lonLat[1]);
  const dx = x - x0;
  const dy = y - y0;
  const dz = z - z0;
  const lon0 = origin.lon * RAD;
  const lat0 = origin.lat * RAD;
  const east = -Math.sin(lon0) * dx + Math.cos(lon0) * dy;
  const north = -Math.sin(lat0) * Math.cos(lon0) * dx - Math.sin(lat0) * Math.sin(lon0) * dy + Math.cos(lat0) * dz;
  return [east, north];
}

/**
 * Local metres east and north of the origin back to WGS84. The inverse of toLocal: Newton steps on toLocal, with the
 * ellipsoid's radii of curvature at the origin as the slope, converge to well under a millimetre within 20 km.
 */
export function toLonLat(origin: Origin, local: LocalPoint): LonLat {
  const sinLat0 = Math.sin(origin.lat * RAD);
  const w = Math.sqrt(1 - E2 * sinLat0 * sinLat0);
  const metresPerDegLat = ((A * (1 - E2)) / (w * w * w)) * RAD;
  const metresPerDegLon = (A / w) * Math.cos(origin.lat * RAD) * RAD;
  let lon = origin.lon + local[0] / metresPerDegLon;
  let lat = origin.lat + local[1] / metresPerDegLat;
  for (let i = 0; i < INVERSE_STEPS; i++) {
    const [e, n] = toLocal(origin, [lon, lat]);
    const de = local[0] - e;
    const dn = local[1] - n;
    lon += de / metresPerDegLon;
    lat += dn / metresPerDegLat;
    if (Math.abs(de) < INVERSE_TOLERANCE_M && Math.abs(dn) < INVERSE_TOLERANCE_M) break;
  }
  return [lon, lat];
}
