import type { DataGapConflict } from "@pmis/shared";
import { describe, expect, it, vi } from "vitest";
import { createGapConflictStore } from "./gap-conflicts";

const conflict: DataGapConflict = {
  code: "data_gaps",
  message: "To save a baseline, first fix these: 3 BOQ items have no rate.",
  action: "baseline_save",
  gaps: [],
};

describe("gap conflict store", () => {
  it("shows the last refused change until dismissed, telling listeners", () => {
    const store = createGapConflictStore();
    const listener = vi.fn();
    store.subscribe(listener);
    expect(store.current()).toBeNull();
    store.publish(conflict);
    expect(store.current()).toBe(conflict);
    store.dismiss();
    expect(store.current()).toBeNull();
    expect(listener).toHaveBeenCalledTimes(2);
  });

  it("covers the plain error message of the conflict on screen, so it is not shown twice", () => {
    const store = createGapConflictStore();
    expect(store.covers(conflict.message)).toBe(false);
    store.publish(conflict);
    expect(store.covers(conflict.message)).toBe(true);
    expect(store.covers("Something else went wrong")).toBe(false);
  });
});
