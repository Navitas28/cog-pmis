import { describe, expect, it } from "vitest";
import { expandPattern, normaliseName, suggestMapping } from "./cad-regions";

const level = { name: "Floor 3", code: "T1-F03" };
const kids = [
  { id: "a", name: "Flat 301", code: "U301" },
  { id: "b", name: "Flat 302", code: "U302" },
  { id: "c", name: "Lobby", code: "Z1" },
];

describe("names", () => {
  it("ignores case, spaces and punctuation", () => {
    expect(normaliseName("Flat-301 ")).toBe(normaliseName("flat 301"));
  });
  it("expands the pattern with the label, the level number and the level code", () => {
    expect(expandPattern("{level}{label}", "01", level)).toBe("301");
    expect(expandPattern("{levelcode}-{label}", "A", level)).toBe("T1-F03-A");
    expect(expandPattern("Flat {level}{label}", "02", { name: "Ground floor", code: "G" })).toBe("Flat 02");
  });
});

describe("suggestMapping", () => {
  it("matches a label to a node by name or code, through the pattern", () => {
    const m = suggestMapping([{ key: "r1", label: "01" }, { key: "r2", label: "02" }, { key: "r3", label: "Lobby" }], kids, "{level}{label}", level);
    expect(m.get("r1")).toBe("a");
    expect(m.get("r2")).toBe("b");
    expect(m.has("r3")).toBe(false);
    expect(suggestMapping([{ key: "r3", label: "lobby" }], kids, "{label}", level).get("r3")).toBe("c");
  });
  it("matches by code too", () => {
    expect(suggestMapping([{ key: "r", label: "u301" }], kids, "{label}", level).get("r")).toBe("a");
  });
  it("leaves a node claimed by two regions, and a name two nodes share, for the person", () => {
    const two = suggestMapping([{ key: "x", label: "Lobby" }, { key: "y", label: "LOBBY" }], kids, "{label}", level);
    expect(two.size).toBe(0);
    const dup = suggestMapping([{ key: "x", label: "Same" }], [{ id: "p", name: "Same", code: "1" }, { id: "q", name: "same", code: "2" }], "{label}", level);
    expect(dup.size).toBe(0);
  });
  it("skips regions with no label", () => {
    expect(suggestMapping([{ key: "x", label: null }], kids, "{label}", level).size).toBe(0);
  });
});
