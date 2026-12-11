/**
 * Public API contracts shared by the API, the web app and external adapters (Photon).
 * See docs/domain-model.md section 22 for the Photon observation contract.
 */
import { z } from "zod";

export const ROLE_KEYS = ["admin", "project_manager", "site_engineer"] as const;
export type RoleKey = (typeof ROLE_KEYS)[number];

export const PROGRESS_SOURCES = ["manual", "import", "ai_accepted", "measurement"] as const;
export type ProgressSource = (typeof PROGRESS_SOURCES)[number];

export const SIDES = ["lhs", "rhs", "both"] as const;
export type Side = (typeof SIDES)[number];

export const observationInput = z
  .object({
    idempotencyKey: z.string().min(1).max(200),
    projectId: z.string().uuid(),
    locationNodeId: z.string().uuid(),
    allocationId: z.string().uuid().optional(),
    /** Stage key from the project's vertical pack stage list. */
    stage: z.string().optional(),
    estimatedPercent: z.number().min(0).max(100),
    /** Optional chainage range in metres, for linear work. */
    fromChainage: z.number().nonnegative().optional(),
    toChainage: z.number().nonnegative().optional(),
    layer: z.string().optional(),
    confidence: z.number().min(0).max(1),
    modelName: z.string().min(1),
    modelVersion: z.string().min(1),
    captureDeviceId: z.string().optional(),
    capturedAt: z.string().datetime(),
    processedAt: z.string().datetime().optional(),
    evidence: z
      .array(z.object({ kind: z.enum(["frame", "mask", "render", "other"]), url: z.string().url() }))
      .default([]),
    note: z.string().max(2000).optional(),
  })
  .refine((o) => (o.fromChainage === undefined) === (o.toChainage === undefined), {
    message: "fromChainage and toChainage must be given together",
  })
  .refine((o) => o.fromChainage === undefined || o.toChainage! > o.fromChainage, {
    message: "toChainage must be greater than fromChainage",
  });
export type ObservationInput = z.infer<typeof observationInput>;

export const OBSERVATION_STATUSES = ["pending_review", "shown", "accepted", "rejected"] as const;
export type ObservationStatus = (typeof OBSERVATION_STATUSES)[number];

/** Observations at or above this confidence show directly as AI estimate; below go to the review queue. */
export const DEFAULT_CONFIDENCE_THRESHOLD = 0.75;

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD");

/**
 * Progress entry input (domain model 12.2). Every call adds new entries; nothing is overwritten.
 * - allocations: quantity done (negative = correction, needs a note) or the stage reached, per allocation.
 * - range: linear work done over a chainage range for one BOQ item (and layer); the range is split over the
 *   allocations it crosses and already-reported stretches are not counted again.
 */
export const progressInput = z.discriminatedUnion("mode", [
  z.object({
    mode: z.literal("allocations"),
    workDate: isoDate,
    note: z.string().trim().max(2000).optional(),
    entries: z
      .array(
        z.union([
          z.object({ allocationId: z.string().uuid(), quantity: z.number().refine((n) => n !== 0, "Quantity cannot be zero") }),
          z.object({ allocationId: z.string().uuid(), stage: z.string().min(1) }),
        ]),
      )
      .min(1)
      .max(500),
  }),
  z
    .object({
      mode: z.literal("range"),
      workDate: isoDate,
      note: z.string().trim().max(2000).optional(),
      boqItemId: z.string().uuid(),
      layer: z.string().nullish(),
      fromChainage: z.number().nonnegative(),
      toChainage: z.number().nonnegative(),
      side: z.enum(SIDES),
    })
    .refine((o) => o.toChainage > o.fromChainage, { message: "End chainage must be greater than start chainage", path: ["toChainage"] }),
]);
export type ProgressInput = z.infer<typeof progressInput>;
