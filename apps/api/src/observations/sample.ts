/**
 * Sample observation generator: stands in for Photon in demos and tests (roadmap Day 4).
 * It produces observations in the public contract format, so they go through the same validation as real ones.
 * Most estimates agree with the site; about one in three sees clearly less (possible over-reporting), and about one
 * in four has low confidence so it lands in the review queue.
 */
import type { ObservationInput, StageDef } from "@pmis/shared";
import { startOfDayIn } from "../common/dates";
import { rng } from "../common/random";

export interface SampleAllocation {
  id: string;
  locationNodeId: string;
  quantity: number;
  /** Cumulative reported quantity. */
  reported: number;
  stages: StageDef[];
  layer: string | null;
  fromChainage: number | null;
  toChainage: number | null;
}

const round1 = (n: number) => Math.round(n * 10) / 10;

/** The last stage fully reached at a percent complete, the same meaning a stage has on a progress entry. */
export function stageAtPercent(stages: StageDef[], percent: number): string | undefined {
  let acc = 0;
  let reached: string | undefined;
  for (const s of stages) {
    acc += s.weight;
    if (percent / 100 + 1e-9 >= acc) reached = s.key;
  }
  return reached;
}

/**
 * Captured a few hours before `now`, but never before the site day began in `timeZone`: site work dated today would
 * otherwise outdate them as soon as they arrive, just after midnight.
 */
export function sampleObservations(opts: { projectId: string; allocations: SampleAllocation[]; count: number; now: Date; timeZone: string; seed: number }): ObservationInput[] {
  const rand = rng(opts.seed);
  const dayStart = startOfDayIn(opts.timeZone, opts.now).getTime();
  // Prefer work in progress, then finished work, since that is where a second opinion matters; shuffle for variety.
  const rank = (a: SampleAllocation) => (a.reported > 0 && a.reported < a.quantity ? 0 : a.reported > 0 ? 1 : 2);
  const pool = opts.allocations
    .filter((a) => a.quantity > 0)
    .map((a) => ({ a, key: rank(a) + rand() }))
    .sort((x, y) => x.key - y.key)
    .map((x) => x.a)
    .slice(0, opts.count);
  return pool.map((a, i) => {
    const reported = (a.reported / a.quantity) * 100;
    const disagrees = i % 3 === 0;
    const estimate = disagrees ? reported - (15 + rand() * 10) : reported + (rand() * 4 - 2);
    const estimatedPercent = round1(Math.min(100, Math.max(0, estimate)));
    const lowConfidence = i % 4 === 1;
    const confidence = Math.round((lowConfidence ? 0.55 + rand() * 0.15 : 0.78 + rand() * 0.17) * 100) / 100;
    const capturedAt = new Date(Math.max(opts.now.getTime() - (2 + i) * 3_600_000, dayStart));
    const range = a.fromChainage !== null && a.toChainage !== null && a.toChainage > a.fromChainage ? { fromChainage: a.fromChainage, toChainage: a.toChainage } : {};
    return {
      idempotencyKey: `sample-${opts.now.getTime()}-${opts.seed}-${i}`,
      projectId: opts.projectId,
      locationNodeId: a.locationNodeId,
      allocationId: a.id,
      stage: a.layer ? undefined : stageAtPercent(a.stages, estimatedPercent),
      estimatedPercent,
      ...range,
      layer: a.layer ?? undefined,
      confidence,
      modelName: "photon-sample",
      modelVersion: "demo-1",
      captureDeviceId: `CAM-${String((i % 4) + 1).padStart(2, "0")}`,
      capturedAt: capturedAt.toISOString(),
      processedAt: new Date(capturedAt.getTime() + 600_000).toISOString(),
      evidence: [],
      note: disagrees ? "Less finished work visible than reported." : undefined,
    };
  });
}
