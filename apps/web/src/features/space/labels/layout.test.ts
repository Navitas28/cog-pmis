import { describe, expect, it } from "vitest";
import { layoutLabels, type LabelBox, type PlacedLabel } from "./layout";

const box = (id: string, x: number, y: number, priority = 0, w = 80, h = 20): LabelBox => ({ id, x, y, w, h, priority });

const overlaps = (a: LabelBox, b: LabelBox) => Math.abs(a.x - b.x) * 2 < a.w + b.w && Math.abs(a.y - b.y) * 2 < a.h + b.h;

describe("layoutLabels", () => {
  it("shows labels that do not touch where they are, in the order given", () => {
    const items = [box("a", 0, 0), box("b", 200, 0), box("c", 0, 100)];
    expect(layoutLabels(items)).toEqual<PlacedLabel[]>([
      { id: "a", x: 0, y: 0, visible: true },
      { id: "b", x: 200, y: 0, visible: true },
      { id: "c", x: 0, y: 100, visible: true },
    ]);
  });

  it("counts labels that only touch as not overlapping", () => {
    expect(layoutLabels([box("a", 0, 0), box("b", 80, 0)]).map((l) => l.visible)).toEqual([true, true]);
  });

  it("lets the higher priority label win a clash, and nudges the other one to its own side of it", () => {
    const placed = layoutLabels([box("floor", 10, 5, 1), box("tower", 0, 0, 5), box("roof", 200, -5, 1), box("crane", 200, 0, 5)]);
    expect(placed).toEqual<PlacedLabel[]>([
      { id: "floor", x: 10, y: 20, visible: true },
      { id: "tower", x: 0, y: 0, visible: true },
      { id: "roof", x: 200, y: -20, visible: true },
      { id: "crane", x: 200, y: 0, visible: true },
    ]);
  });

  it("keeps stacked labels in their order on screen, whichever wins a clash", () => {
    // Levels of a tower, lowest first, the upper ones with the higher priority: names must read top to bottom in order.
    const items = Array.from({ length: 4 }, (_, i) => box(`level-${i + 1}`, 0, 100 - i * 12, i));
    const placed = layoutLabels(items).filter((p) => p.visible);
    const ys = placed.map((p) => p.y);
    expect(ys).toEqual([...ys].sort((a, b) => b - a));
  });

  it("hides labels that would sit on an obstacle (the chrome over the canvas), and never nudges one onto it", () => {
    // "pushed" clashes with "winner" and would slide below it, onto the bar under them.
    const placed = layoutLabels([box("free", 0, 0), box("under", 300, 0), box("winner", 600, 0, 5), box("pushed", 600, 5)], [{ x: 300, y: 0, w: 200, h: 100 }, { x: 600, y: 30, w: 300, h: 20 }]);
    expect(placed).toEqual<PlacedLabel[]>([
      { id: "free", x: 0, y: 0, visible: true },
      { id: "under", x: 300, y: 0, visible: false },
      { id: "winner", x: 600, y: 0, visible: true },
      { id: "pushed", x: 600, y: 5, visible: false },
    ]);
  });

  it("slides past every label on its way, and hides a label that would move too far from its anchor", () => {
    const placed = layoutLabels([box("above", 0, -20, 9), box("main", 0, 0, 9), box("low", 0, 0, 1), box("lost", 5, 0, 0), box("below", 0, 40, 9)]);
    expect(placed).toEqual<PlacedLabel[]>([
      { id: "above", x: 0, y: -20, visible: true },
      { id: "main", x: 0, y: 0, visible: true },
      { id: "low", x: 0, y: 20, visible: true },
      { id: "lost", x: 5, y: 0, visible: false },
      { id: "below", x: 0, y: 40, visible: true },
    ]);
  });

  it("breaks ties in priority by the order given, so the layout never flickers between frames", () => {
    const a = layoutLabels([box("first", 0, 0, 2), box("second", 0, 5, 2), box("third", 0, -5, 2)]);
    expect(a.map((l) => [l.id, l.visible])).toEqual([
      ["first", true],
      ["second", true],
      ["third", true],
    ]);
    expect(a.find((l) => l.id === "first")!.y).toBe(0);
    expect(layoutLabels([box("first", 0, 0, 2), box("second", 0, 5, 2), box("third", 0, -5, 2)])).toEqual(a);
  });

  it("never lets two visible labels overlap in a crowded scene", () => {
    // A tower's floor labels stacked 12 px apart, plus a few scattered ones, with mixed priorities.
    const items = [
      ...Array.from({ length: 12 }, (_, i) => box(`floor-${i}`, 300, 400 - i * 12, i % 3, 90, 18)),
      ...Array.from({ length: 30 }, (_, i) => box(`p-${i}`, (i * 37) % 500, (i * 53) % 400, (i * 7) % 5, 70, 18)),
    ];
    const placed = layoutLabels(items);
    expect(placed.map((p) => p.id)).toEqual(items.map((i) => i.id));
    const shown = placed.flatMap((p, i) => (p.visible ? [{ ...items[i]!, x: p.x, y: p.y }] : []));
    expect(shown.length).toBeGreaterThan(10);
    for (let i = 0; i < shown.length; i++) for (let j = i + 1; j < shown.length; j++) expect(overlaps(shown[i]!, shown[j]!), `${shown[i]!.id} and ${shown[j]!.id}`).toBe(false);
  });

  it("slides past labels of other heights on its way until it is clear of them all", () => {
    const placed = layoutLabels([box("left", 0, 0, 9, 80, 20), box("right", 150, 8, 9, 80, 30), box("wide", 75, 5, 0, 200, 20)]);
    expect(placed.map((p) => p.visible)).toEqual([true, true, true]);
    expect(placed[2]!.y).toBe(33);
  });

  it("places nothing for no labels", () => {
    expect(layoutLabels([])).toEqual([]);
  });
});
