import { describe, expect, it } from "vitest";
import type { Pos } from "./geo";
import { cornersOf, type DrawEvent, type DrawState, drawIssue, drawKeyEvent, drawnPolygon, drawReducer, EMPTY_DRAWING, MAX_CORNERS } from "./draw-polygon";

const run = (events: DrawEvent[], from: DrawState = EMPTY_DRAWING) => events.reduce(drawReducer, from);
const click = (at: Pos, hit?: number): DrawEvent => ({ type: "click", at, hit });
const square: Pos[] = [
  [77, 12],
  [77.001, 12],
  [77.001, 12.001],
  [77, 12.001],
];

describe("drawing a polygon", () => {
  it("clicks add corners and a double-click closes the ring", () => {
    const s = run([...square.map((p) => click(p)), { type: "close" }]);
    expect(drawnPolygon(s)).toEqual({ type: "Polygon", coordinates: [[...square, square[0]]] });
  });

  it("a click on the first corner closes the ring once it has 3 corners", () => {
    const s = run([click([0, 0]), click([1, 0]), click([1, 1]), click([0, 0], 0)]);
    expect(s.closed).toBe(true);
    expect(s.corners).toHaveLength(3);
  });

  it("a click on an existing corner does not add it again, as the two clicks of a double-click", () => {
    const s = run([click([0, 0]), click([1, 0]), click([1, 0], 1)]);
    expect(s.corners).toEqual([
      [0, 0],
      [1, 0],
    ]);
    expect(s.closed).toBe(false);
  });

  it("closing with fewer than 3 corners leaves it open, and an open drawing gives no polygon", () => {
    const s = run([click([0, 0]), click([1, 0]), { type: "close" }]);
    expect(s.closed).toBe(false);
    expect(drawnPolygon(s)).toBeNull();
    expect(drawIssue(s)).toBe("too_few");
  });

  it("clicks after closing change nothing", () => {
    const closed = run([...square.map((p) => click(p)), { type: "close" }]);
    expect(run([click([5, 5])], closed)).toEqual(closed);
  });

  it("undo takes the last corner off, and on a closed ring opens it first", () => {
    const closed = run([...square.map((p) => click(p)), { type: "close" }]);
    const opened = run([{ type: "undo" }], closed);
    expect(opened).toEqual({ corners: square, closed: false });
    expect(run([{ type: "undo" }], opened).corners).toEqual(square.slice(0, 3));
    expect(run([{ type: "undo" }], EMPTY_DRAWING)).toEqual(EMPTY_DRAWING);
  });

  it("a corner moves when dragged, and a dragged edge midpoint becomes a new corner", () => {
    const closed = run([...square.map((p) => click(p)), { type: "close" }]);
    const moved = run([{ type: "move", index: 2, to: [77.002, 12.002] }], closed);
    expect(moved.corners[2]).toEqual([77.002, 12.002]);
    const inserted = run([{ type: "insert", after: 0, at: [77.0005, 11.999] }], closed);
    expect(inserted.corners).toEqual([square[0], [77.0005, 11.999], ...square.slice(1)]);
    expect(inserted.closed).toBe(true);
  });

  it("reset starts again, or loads an existing ring closed", () => {
    const closed = run([...square.map((p) => click(p)), { type: "close" }]);
    expect(run([{ type: "reset" }], closed)).toEqual(EMPTY_DRAWING);
    expect(run([{ type: "reset", corners: square }])).toEqual({ corners: square, closed: true });
  });

  it("a ring that crosses itself is not a polygon", () => {
    const bowTie: Pos[] = [
      [0, 0],
      [1, 1],
      [1, 0],
      [0, 1],
    ];
    const s = run([...bowTie.map((p) => click(p)), { type: "close" }]);
    expect(s.closed).toBe(true);
    expect(drawIssue(s)).toBe("crosses_itself");
    expect(drawnPolygon(s)).toBeNull();
  });

  it("stops adding corners at the most a footprint may have", () => {
    const many = Array.from({ length: MAX_CORNERS + 5 }, (_, i): Pos => [Math.cos(i / 100), Math.sin(i / 100)]);
    const s = run(many.map((p) => click(p)));
    expect(s.corners).toHaveLength(MAX_CORNERS);
    expect(MAX_CORNERS).toBe(500);
  });

  it("an existing polygon is edited from its corners, without the closing repeat", () => {
    expect(cornersOf({ coordinates: [[...square, square[0]!]] })).toEqual(square);
  });

  it("keys drive the drawing, but not while a field or a button has the focus", () => {
    const key = (key: string, tagName = "CANVAS", ctrlKey = false) => drawKeyEvent({ key, ctrlKey, metaKey: false, target: { tagName } as unknown as EventTarget });
    expect(key("Backspace")).toEqual({ type: "undo" });
    expect(key("z", "CANVAS", true)).toEqual({ type: "undo" });
    expect(key("Enter")).toEqual({ type: "close" });
    expect(key("Enter", "BUTTON")).toBeNull();
    expect(key("Backspace", "INPUT")).toBeNull();
    expect(key("a")).toBeNull();
  });

  it("a closed, simple ring has no issue", () => {
    expect(drawIssue(run([...square.map((p) => click(p)), { type: "close" }]))).toBeNull();
    expect(drawIssue(run(square.map((p) => click(p))))).toBe("open");
  });
});
