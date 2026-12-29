import { describe, expect, it } from "vitest";
import { pendingRefetch } from "./pending-refetch";

describe("pendingRefetch", () => {
  it("starts at 5 seconds and slows down to 2 minutes", () => {
    const next = pendingRefetch();
    expect([1, 2, 3, 4, 5, 6, 7].map((n) => next(["a"], n))).toEqual([5_000, 10_000, 20_000, 40_000, 80_000, 120_000, 120_000]);
  });

  it("stops when nothing is pending, and starts at 5 seconds for parties that become pending later", () => {
    const next = pendingRefetch();
    for (let n = 1; n <= 20; n++) expect(next([], n)).toBe(false);
    expect(next(["a"], 21)).toBe(5_000);
    expect(next(["a"], 22)).toBe(10_000);
    // A second import while the first still waits.
    expect(next(["a", "b"], 23)).toBe(5_000);
    // Parties that finish do not start it again.
    expect(next(["b"], 24)).toBe(10_000);
  });

  it("gives the same answer when asked again for the same load, and copes with a count that starts over", () => {
    const next = pendingRefetch();
    expect([next(["a"], 8), next(["a"], 8), next(["a"], 9), next(["a"], 9)]).toEqual([5_000, 5_000, 10_000, 10_000]);
    expect(next(["a"], 1)).toBe(5_000);
  });
});
