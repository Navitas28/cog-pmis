import { describe, expect, it } from "vitest";
import { applyPlacement, fitPlacement, unapplyPlacement } from "./cad-placement";

const near = (a: number, b: number, d = 1e-6) => expect(Math.abs(a - b)).toBeLessThan(d);

describe("fitPlacement", () => {
  it("finds a rotation and a move that put both points where they belong", () => {
    // A drawing in millimetres: A1 at (1000, 2000), D4 at (13000, 2000), twelve metres apart along the drawing's x axis.
    // On the building they are 12 m apart along north, starting at (50, 80).
    const fit = fitPlacement(0.001, [1000, 2000], [13000, 2000], [50, 80], [50, 92]);
    expect(fit.ok).toBe(true);
    if (!fit.ok) return;
    near(fit.transform.rotation, Math.PI / 2);
    const [e1, n1] = applyPlacement(fit.transform, 1000, 2000);
    const [e2, n2] = applyPlacement(fit.transform, 13000, 2000);
    near(e1, 50);
    near(n1, 80);
    near(e2, 50);
    near(n2, 92);
  });

  it("round trips a point through the placement", () => {
    const fit = fitPlacement(0.01, [0, 0], [100, 0], [10, 10], [11, 10]);
    if (!fit.ok) throw new Error("no fit");
    const [e, n] = applyPlacement(fit.transform, 37, -12);
    const [x, y] = unapplyPlacement(fit.transform, e, n);
    near(x, 37);
    near(y, -12);
  });

  it("says the unit is probably wrong, with the unit that would agree, instead of stretching", () => {
    // Drawing says 12 000 units; on the building 12 m. At 1 m per unit that is 12 000 m: far off.
    const fit = fitPlacement(1, [0, 0], [12000, 0], [0, 0], [12, 0]);
    expect(fit.ok).toBe(false);
    if (fit.ok) return;
    expect(fit.reason).toBe("unit_mismatch");
    near(fit.suggestedMetresPerUnit!, 0.001, 1e-9);
    expect(fit.message).toMatch(/unit is probably wrong/);
  });

  it("accepts a half percent of disagreement and refuses more", () => {
    expect(fitPlacement(1, [0, 0], [100, 0], [0, 0], [100.4, 0]).ok).toBe(true);
    expect(fitPlacement(1, [0, 0], [100, 0], [0, 0], [101, 0]).ok).toBe(false);
  });

  it("refuses two points in the same place", () => {
    const fit = fitPlacement(1, [5, 5], [5, 5], [0, 0], [1, 0]);
    expect(fit.ok === false && fit.reason).toBe("same_points");
  });
});
