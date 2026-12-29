import { describe, expect, it } from "vitest";
import { goesPast, lineage, placesWithWork } from "./rangePlaces";

const locations = [
  { id: "north", parentId: null },
  { id: "n1", parentId: "north" },
  { id: "n2", parentId: "north" },
  { id: "south", parentId: null },
];

describe("places of a chainage range", () => {
  it("lists a location with those above it", () => {
    expect(lineage(locations)("n1")).toEqual(["n1", "north"]);
    expect(lineage(locations)("unknown")).toEqual([]);
  });

  it("keeps the locations with work at or below them", () => {
    expect(placesWithWork(locations, [{ locationNodeId: "n2" }, { locationNodeId: "n2" }]).map((l) => l.id)).toEqual(["north", "n2"]);
    expect(placesWithWork(locations, [])).toEqual([]);
  });

  it("tells when a range goes past the chosen location", () => {
    const stretch = { fromChainage: "500.000", toChainage: "1000.000" };
    expect(goesPast(stretch, 500, 1000)).toBe(false);
    expect(goesPast(stretch, 500, 1001)).toBe(true);
    expect(goesPast(stretch, 0, 1000)).toBe(true);
    expect(goesPast({ fromChainage: null, toChainage: null }, 0, 9000)).toBe(false);
  });
});
