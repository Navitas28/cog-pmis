import { describe, expect, it } from "vitest";
import { parseSpaceSearch, serialiseSpaceSearch } from "./url-state";

const TOWER = "00000000-0000-4000-8000-000000000101";

describe("parseSpaceSearch", () => {
  it("reads a shared view: node, mode, date, camera view, explode and layers", () => {
    expect(parseSpaceSearch({ node: TOWER, mode: "variance", at: "2026-11-30", view: "top", explode: 0.5, layers: ["gsb", "wmm"] })).toEqual({
      node: TOWER,
      mode: "variance",
      at: "2026-11-30",
      view: "top",
      explode: 0.5,
      layers: ["gsb", "wmm"],
    });
  });

  it("gives the defaults for an empty search", () => {
    expect(parseSpaceSearch({})).toEqual({});
  });

  it("drops values that are not valid", () => {
    expect(parseSpaceSearch({ node: "not-an-id", mode: "colour", at: "30/11/2026", view: "north", explode: "lots", layers: "gsb" })).toEqual({});
    expect(parseSpaceSearch({ at: "2026-13-40" })).toEqual({});
  });

  it("reads numbers written as text and keeps explode within 0-1", () => {
    expect(parseSpaceSearch({ explode: "1" })).toEqual({ explode: 1 });
    expect(parseSpaceSearch({ explode: 3 })).toEqual({ explode: 1 });
    expect(parseSpaceSearch({ explode: 0 })).toEqual({});
  });

  it("keeps an empty layer list: every layer hidden is a choice too", () => {
    expect(parseSpaceSearch({ layers: [] })).toEqual({ layers: [] });
    expect(parseSpaceSearch({ layers: ["gsb", 3, ""] })).toEqual({ layers: ["gsb"] });
  });

  it("keeps the comment thread open over the 3D view", () => {
    expect(parseSpaceSearch({ node: TOWER, thread: `location:${TOWER}` })).toEqual({ node: TOWER, thread: `location:${TOWER}` });
  });
});

describe("serialiseSpaceSearch", () => {
  it("leaves the defaults out so URLs stay short", () => {
    expect(serialiseSpaceSearch({ mode: "progress", view: "3d", explode: 0 })).toEqual({});
  });

  it("writes the state that differs from the defaults", () => {
    expect(serialiseSpaceSearch({ node: TOWER, mode: "ai", at: "2026-10-31", view: "east", explode: 0.333333, layers: ["bc"] })).toEqual({
      node: TOWER,
      mode: "ai",
      at: "2026-10-31",
      view: "east",
      explode: 0.33,
      layers: ["bc"],
    });
  });

  it("keeps the comment thread", () => {
    expect(serialiseSpaceSearch({ mode: "schedule", thread: `location:${TOWER}` })).toEqual({ mode: "schedule", thread: `location:${TOWER}` });
  });

  it("reads back what it wrote", () => {
    const state = { node: TOWER, mode: "variance" as const, at: "2027-01-31", view: "south" as const, explode: 1, layers: [], thread: "task:x" };
    expect(parseSpaceSearch(serialiseSpaceSearch(state))).toEqual(state);
  });
});
