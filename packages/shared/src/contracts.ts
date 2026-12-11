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
