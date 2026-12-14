import { describe, expect, it } from "vitest";
import { ROAD_ORIGIN } from "../fixtures/road-alignment";
import { toLocal, toLonLat, type LonLat } from "./frame";

const WHITEFIELD = { lon: 77.74819, lat: 12.97039 };

describe("toLocal", () => {
  it("puts the origin at 0, 0", () => {
    const [x, y] = toLocal(WHITEFIELD, [WHITEFIELD.lon, WHITEFIELD.lat]);
    expect(x).toBeCloseTo(0, 6);
    expect(y).toBeCloseTo(0, 6);
  });

  it("gives metres east and north on the WGS84 ellipsoid within 0.5 m at 20 km", () => {
    // Known geodesic lengths: 0.18 degrees of meridian from the equator is 19 903.4 m, 0.18 degrees along the equator
    // is 20 037.5 m (6 378 137 m x 0.18 x pi / 180).
    const equator = { lon: 0, lat: 0 };
    const [nx, ny] = toLocal(equator, [0, 0.18]);
    expect(nx).toBeCloseTo(0, 6);
    expect(Math.abs(ny - 19_903.4)).toBeLessThan(0.5);
    const [ex, ey] = toLocal(equator, [0.18, 0]);
    expect(Math.abs(ex - 20_037.5)).toBeLessThan(0.5);
    expect(ey).toBeCloseTo(0, 6);
  });

  it("measures the seeded tower footprint at about 40 m east-west by 18 m north-south", () => {
    const sw = toLocal(WHITEFIELD, [77.748006, 12.970309]);
    const se = toLocal(WHITEFIELD, [77.748374, 12.970309]);
    const nw = toLocal(WHITEFIELD, [77.748006, 12.970471]);
    // 0.000368 degrees of longitude at 12.97 N and 0.000162 degrees of latitude (Vincenty: 39.92 m and 17.92 m).
    expect(se[0] - sw[0]).toBeCloseTo(39.92, 1);
    expect(nw[1] - sw[1]).toBeCloseTo(17.92, 1);
    expect(sw[0]).toBeLessThan(0);
    expect(sw[1]).toBeLessThan(0);
  });
});

describe("toLonLat", () => {
  it.each<[string, LonLat]>([
    ["at the origin", [ROAD_ORIGIN.lon, ROAD_ORIGIN.lat]],
    ["the start of the road fixture, 1.5 km south", [76.655924, 12.320005]],
    ["20 km north-east", [ROAD_ORIGIN.lon + 0.13, ROAD_ORIGIN.lat + 0.13]],
    ["20 km south-west", [ROAD_ORIGIN.lon - 0.13, ROAD_ORIGIN.lat - 0.13]],
  ])("is the inverse of toLocal %s, to the millimetre", (_, p) => {
    const back = toLonLat(ROAD_ORIGIN, toLocal(ROAD_ORIGIN, p));
    // 1e-8 degrees is about a millimetre.
    expect(Math.abs(back[0] - p[0])).toBeLessThan(1e-8);
    expect(Math.abs(back[1] - p[1])).toBeLessThan(1e-8);
  });

  it("turns local metres back into WGS84 at high latitudes too", () => {
    const north = { lon: 10, lat: 70 };
    const p: LonLat = [10.4, 70.1];
    const back = toLonLat(north, toLocal(north, p));
    expect(Math.abs(back[0] - p[0])).toBeLessThan(1e-8);
    expect(Math.abs(back[1] - p[1])).toBeLessThan(1e-8);
  });
});
