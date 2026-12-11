import { observationInput } from "@pmis/shared";
import { describe, expect, it } from "vitest";
import { sampleObservations, stageAtPercent } from "./sample";

const stages = [
  { key: "shuttering", weight: 0.2 },
  { key: "reinforcement", weight: 0.3 },
  { key: "slab_cast", weight: 0.4 },
  { key: "deshuttering", weight: 0.1 },
];
const allocations = Array.from({ length: 10 }, (_, i) => ({
  id: `00000000-0000-4000-8000-00000000000${i}`,
  locationNodeId: "00000000-0000-4000-8000-0000000000aa",
  quantity: 100,
  reported: 40 + i * 6,
  stages,
  layer: null,
  fromChainage: null,
  toChainage: null,
}));

describe("sample observations", () => {
  const obs = sampleObservations({ projectId: "00000000-0000-4000-8000-0000000000bb", allocations, count: 6, now: new Date("2026-12-11T06:00:00Z"), seed: 3 });

  it("produces valid observations for allocations with reported progress", () => {
    expect(obs).toHaveLength(6);
    for (const o of obs) expect(observationInput.safeParse(o).success).toBe(true);
    expect(new Set(obs.map((o) => o.idempotencyKey)).size).toBe(6);
  });

  it("mixes estimates that agree with the site and ones that see clearly less", () => {
    const gaps = obs.map((o) => allocations.find((a) => a.id === o.allocationId)!.reported - o.estimatedPercent);
    expect(gaps.filter((g) => Math.abs(g) <= 3).length).toBeGreaterThan(0);
    expect(gaps.filter((g) => g >= 12).length).toBeGreaterThan(0);
  });

  it("includes low-confidence observations that need review", () => {
    expect(obs.some((o) => o.confidence < 0.75)).toBe(true);
    expect(obs.some((o) => o.confidence >= 0.75)).toBe(true);
  });

  it("names the last stage fully reached at the estimated percent, as site progress entries do", () => {
    const o = obs.find((x) => x.estimatedPercent >= 50 && x.estimatedPercent < 90)!;
    expect(o.stage).toBe("reinforcement");
    expect(stageAtPercent(stages, 19)).toBeUndefined();
    expect(stageAtPercent(stages, 90)).toBe("slab_cast");
    expect(stageAtPercent(stages, 100)).toBe("deshuttering");
  });
});
