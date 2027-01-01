/**
 * Public API contracts shared by the API, the web app and external adapters (Photon).
 * See docs/domain-model.md section 22 for the Photon observation contract.
 */
import { z } from "zod";

export const PROGRESS_SOURCES = ["manual", "import", "ai_accepted", "measurement"] as const;
export type ProgressSource = (typeof PROGRESS_SOURCES)[number];

export const SIDES = ["lhs", "rhs", "both"] as const;
export type Side = (typeof SIDES)[number];

/** What a range entry does to the covered work: add the stretch, or remove it again (a range correction). */
export const RANGE_ACTIONS = ["add", "remove"] as const;
export type RangeAction = (typeof RANGE_ACTIONS)[number];

export const observationInput = z
  .object({
    idempotencyKey: z.string().min(1).max(200),
    projectId: z.string().uuid(),
    locationNodeId: z.string().uuid(),
    /**
     * The work observed: an allocation, an activity, or an allocation of that activity (ADR 0006 revision 1).
     * Estimated percent is the share done of the allocation when one is given, else of the activity.
     */
    allocationId: z.string().uuid().optional(),
    activityId: z.string().uuid().optional(),
    /** Stage key from the stage list of the allocation's item; needs an allocation. */
    stage: z.string().optional(),
    estimatedPercent: z.number().min(0).max(100),
    /** Optional chainage range in metres, for linear work. */
    fromChainage: z.number().nonnegative().optional(),
    toChainage: z.number().nonnegative().optional(),
    /**
     * True when estimatedPercent is of the observed chainage range, not of the whole work (ADR 0006 revision 2):
     * 100 says the range is done, 0 that it is not. Accepting adds or removes coverage over the range.
     */
    percentOfRange: z.boolean().optional(),
    layer: z.string().optional(),
    confidence: z.number().min(0).max(1),
    modelName: z.string().min(1),
    modelVersion: z.string().min(1),
    captureDeviceId: z.string().optional(),
    /** Where the frame was taken (WGS84), with the GPS accuracy in metres when known. */
    position: z
      .object({ lat: z.number().min(-90).max(90), lng: z.number().min(-180).max(180), accuracyM: z.number().nonnegative().max(100_000).optional() })
      .optional(),
    capturedAt: z.string().datetime(),
    processedAt: z.string().datetime().optional(),
    evidence: z
      .array(z.object({ kind: z.enum(["frame", "mask", "render", "other"]), url: z.string().url() }))
      .default([]),
    note: z.string().max(2000).optional(),
  })
  .refine((o) => o.allocationId !== undefined || o.activityId !== undefined, {
    message: "Give allocationId or activityId, or both",
  })
  .refine((o) => (o.fromChainage === undefined) === (o.toChainage === undefined), {
    message: "fromChainage and toChainage must be given together",
  })
  .refine((o) => o.fromChainage === undefined || o.toChainage! > o.fromChainage, {
    message: "toChainage must be greater than fromChainage",
  })
  .refine((o) => !o.percentOfRange || (o.fromChainage !== undefined && o.allocationId !== undefined), {
    message: "A percent of the range needs a chainage range and an allocationId",
    path: ["percentOfRange"],
  })
  .refine((o) => !o.percentOfRange || o.estimatedPercent === 0 || o.estimatedPercent === 100, {
    message: "Over a range, estimatedPercent is 100 (done) or 0 (not done). Send a partly done range as separate stretches.",
    path: ["estimatedPercent"],
  })
  .refine((o) => !o.percentOfRange || o.stage === undefined, {
    message: "A stage is of the whole allocation, so it cannot come with a percent of the range",
    path: ["stage"],
  });
export type ObservationInput = z.infer<typeof observationInput>;

export const OBSERVATION_STATUSES = ["pending_review", "shown", "accepted", "rejected"] as const;
export type ObservationStatus = (typeof OBSERVATION_STATUSES)[number];

export const observationReject = z.object({ reason: z.string().trim().min(3, "Give a reason of at least 3 characters").max(500) });
export type ObservationReject = z.infer<typeof observationReject>;

export const CASH_GRANULARITIES = ["month", "quarter", "year"] as const;
export type CashGranularity = (typeof CASH_GRANULARITIES)[number];
/** Basis of actual inflow and outflow in cash flow reports (domain model 13.1). */
export const INFLOW_BASES = ["billed", "certified", "received"] as const;
export const OUTFLOW_BASES = ["committed", "invoiced", "paid"] as const;
/**
 * What a cash forecast line rests on (domain model 13.1, ADR 0015), strongest evidence first: a certified bill, a bill
 * sent to the customer, approved measurements not billed yet, or planned work (reported but not measured, or still to
 * do on its projected dates).
 */
export const FORECAST_BASES = ["certified", "billed", "measured_not_billed", "planned"] as const;
export type ForecastBasis = (typeof FORECAST_BASES)[number];
export const FORECAST_BASIS_LABELS: Record<ForecastBasis, string> = {
  certified: "Certified",
  billed: "Billed",
  measured_not_billed: "Measured, not billed",
  planned: "Planned",
};

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, { message: "Use YYYY-MM-DD", abort: true });

/**
 * Progress entry input (domain model 12.2). Every call adds new entries; nothing is overwritten.
 * - allocations: quantity done (negative = correction, needs a note) or the stage reached, per allocation.
 * - range: linear work done over a chainage range for one BOQ item (and layer); the range is split over the
 *   allocations it crosses and already-reported stretches are not counted again.
 *   locationNodeId limits it to the work at that location and below. A range that still lies at more than one place
 *   (two packages whose chainage both starts at 0) is refused, as it cannot tell which one is meant.
 *   With action "remove" it is a range correction: the stretch is taken out of the covered work again, which needs a note.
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
      locationNodeId: z.string().uuid().optional(),
      fromChainage: z.number().nonnegative(),
      toChainage: z.number().nonnegative(),
      side: z.enum(SIDES),
      action: z.enum(RANGE_ACTIONS).default("add"),
    })
    .refine((o) => o.toChainage > o.fromChainage, { message: "End chainage must be greater than start chainage", path: ["toChainage"] })
    .refine((o) => o.action !== "remove" || !!o.note, { message: "A range correction needs a note with the reason", path: ["note"] }),
]);
export type ProgressInput = z.infer<typeof progressInput>;

// ---------- Period review (domain model 12.6) ----------

// Period kind, close day, behind-target threshold and the variance reason list are settings (settings.ts).

/** Opens the next period. startDate is only used for a project's first period, to start reviews from a past period. */
export const periodOpenInput = z.object({ startDate: isoDate.optional() });
export type PeriodOpenInput = z.infer<typeof periodOpenInput>;

export const periodTargetsInput = z.object({
  targets: z
    .array(z.object({ allocationId: z.string().uuid(), targetQuantity: z.number().nonnegative() }))
    .min(1)
    .max(5000),
});
export type PeriodTargetsInput = z.infer<typeof periodTargetsInput>;

export const varianceReviewInput = z.object({
  /** Key of a variance reason in use in the project's settings. */
  reason: z.string().min(1, "Choose a reason").max(40),
  recoveryAction: z.string().trim().min(3, "Describe the recovery action in at least 3 characters").max(500),
  ownerId: z.string().uuid(),
  dueDate: isoDate,
});
export type VarianceReviewInput = z.infer<typeof varianceReviewInput>;

// Task statuses and inputs: collaboration.ts.

// ---------- Project status (domain model 19) ----------

/**
 * on_track, delayed, critical: achieved progress against planned progress to date. no_value: the project has a dated
 * baseline but no value to weigh planned progress by (HealthReason says the first missing step). no_plan: no active
 * baseline with dates.
 */
export const PROJECT_HEALTH = ["on_track", "delayed", "critical", "no_value", "no_plan"] as const;
export type ProjectHealth = (typeof PROJECT_HEALTH)[number];

/**
 * Why a project's status is no_value: the first missing step, in this order. no_priced_items: no BOQ item has both a
 * quantity and a rate. no_allocations: no allocation carries value. baseline_no_value: the active baseline was frozen
 * with no planned value while allocations now carry value, so a new baseline is needed.
 */
export const HEALTH_REASONS = ["no_priced_items", "no_allocations", "baseline_no_value"] as const;
export type HealthReason = (typeof HEALTH_REASONS)[number];
// The delayed and critical thresholds are settings (settings.ts).

/** What the home screen lists under "Needs attention", worst first. */
export const ATTENTION_KINDS = ["critical", "blocking_gaps", "overdue_action", "period_to_close", "delayed", "ai_variance", "pending_review"] as const;
export type AttentionKind = (typeof ATTENTION_KINDS)[number];

// ---------- Files and photos (ADR 0008) ----------

/** Records that files can be attached to. */
/** `snag` holds photos of a defect, `snag_fix` photos of its fix; both point at the snag (ADR 0033). */
export const MEDIA_ENTITY_TYPES = ["progress_entry", "snag", "snag_fix", "daily_note"] as const;
export type MediaEntityType = (typeof MEDIA_ENTITY_TYPES)[number];
export const PHOTO_MIME_TYPES = ["image/jpeg", "image/png", "image/webp"] as const;
export const MAX_PHOTO_BYTES = 15 * 1024 * 1024;
export const MAX_PHOTOS_PER_UPLOAD = 12;
export const MEDIA_VARIANTS = ["thumb", "preview", "original"] as const;
export type MediaVariant = (typeof MEDIA_VARIANTS)[number];

/**
 * Step 1 of an upload: ask for signed links. Each file is then PUT straight to storage with the returned headers,
 * and step 2 (`mediaCompleteInput`) asks the server to check the bytes and attach the files.
 */
export const mediaUploadInput = z.object({
  entityType: z.enum(MEDIA_ENTITY_TYPES),
  entityIds: z.array(z.string().uuid()).min(1).max(500),
  files: z
    .array(
      z.object({
        fileName: z.string().trim().min(1).max(200),
        size: z.number().int().positive().max(MAX_PHOTO_BYTES, "Photos can be at most 15 MB"),
        contentType: z.enum(PHOTO_MIME_TYPES, { message: "Use a JPEG, PNG or WebP photo" }),
      }),
    )
    .min(1)
    .max(MAX_PHOTOS_PER_UPLOAD),
});
export type MediaUploadInput = z.infer<typeof mediaUploadInput>;

export const mediaCompleteInput = z.object({ mediaIds: z.array(z.string().uuid()).min(1).max(MAX_PHOTOS_PER_UPLOAD) });
export type MediaCompleteInput = z.infer<typeof mediaCompleteInput>;

/** A stored photo as lists and maps show it. Bytes are fetched from `/projects/:id/media/:mediaId?variant=`. */
export interface MediaSummary {
  id: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  width: number | null;
  height: number | null;
  takenAt: string | null;
  lat: number | null;
  lon: number | null;
  createdAt: string;
  author: string | null;
}

// ---------- Spatial (domain model 18, ADR 0009) ----------

const lon = z.number().min(-180).max(180);
const lat = z.number().min(-90).max(90);
const position = z.tuple([lon, lat]).or(z.tuple([lon, lat, z.number()]).transform(([x, y]) => [x, y] as [number, number]));
const ring = z
  .array(position)
  .min(4)
  .refine((r) => r[0]![0] === r[r.length - 1]![0] && r[0]![1] === r[r.length - 1]![1], "A polygon ring must end where it starts");

/** A project's site: a point (the gate or centre) or the site boundary. WGS84 longitude, latitude. */
export const siteGeometryInput = z.object({
  geometry: z
    .discriminatedUnion("type", [
      z.object({ type: z.literal("Point"), coordinates: position }),
      z.object({ type: z.literal("Polygon"), coordinates: z.array(ring).min(1).max(20) }),
    ])
    .nullable(),
});
export type SiteGeometryInput = z.infer<typeof siteGeometryInput>;

/** The centreline of a linear asset, in chainage order. Imported from KML, KMZ, GPX or GeoJSON. */
export const alignmentInput = z.object({
  geometry: z.object({ type: z.literal("LineString"), coordinates: z.array(position).min(2).max(50_000) }),
  /** Reverse the line when the file runs from the end chainage to the start. */
  reverse: z.boolean().optional(),
});
export type AlignmentInput = z.infer<typeof alignmentInput>;

/** The alignment length may differ from the chainage length by this share before the import warns. */
export const ALIGNMENT_LENGTH_TOLERANCE = 0.05;
