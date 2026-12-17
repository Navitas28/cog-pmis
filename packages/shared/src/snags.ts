/**
 * Snag contracts (domain model 15.1, ADR 0033): a defect to fix before handover. Raised with photos and a location,
 * fixed with proof, and closed by someone other than the person who fixed it. Shared by the API and the web app.
 */
import { z } from "zod";
import { mediaUploadInput } from "./contracts.js";

/** open: to be fixed. resolved: marked fixed, waiting to be checked. closed: checked and accepted. */
export const SNAG_STATUSES = ["open", "resolved", "closed"] as const;
export type SnagStatus = (typeof SNAG_STATUSES)[number];
export const SNAG_STATUS_NAMES: Record<SnagStatus, string> = { open: "Open", resolved: "Fixed, to check", closed: "Closed" };

/** How a snag was dealt with: fixed on site, or found not to be a defect. Both still need checking. */
export const SNAG_RESOLUTIONS = ["fixed", "not_applicable"] as const;
export type SnagResolution = (typeof SNAG_RESOLUTIONS)[number];
export const SNAG_RESOLUTION_NAMES: Record<SnagResolution, string> = { fixed: "Fixed", not_applicable: "Not a defect" };

/** Whose snag it is: found by our own team, or raised on behalf of the customer. */
export const SNAG_RAISED_FOR = ["own", "customer"] as const;
export type SnagRaisedFor = (typeof SNAG_RAISED_FOR)[number];

export const SNAG_EVENT_KINDS = ["raised", "edited", "assigned", "resolved", "checker_changed", "closed", "sent_back", "reopened"] as const;
export type SnagEventKind = (typeof SNAG_EVENT_KINDS)[number];

/** Photos of the defect, and photos of the fix. */
export const SNAG_PHOTO_STAGES = ["before", "after"] as const;
export type SnagPhotoStage = (typeof SNAG_PHOTO_STAGES)[number];

export const snagCode = (number: number) => `SNG-${String(number).padStart(3, "0")}`;

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD");
const uuid = z.string().uuid();

const snagFields = {
  title: z.string().trim().min(3, "Say what is wrong in at least 3 characters").max(200),
  description: z.string().trim().max(4000).nullable(),
  locationNodeId: uuid,
  /** Where exactly, inside the location: "Lobby, next to the lift". */
  spot: z.string().trim().max(200).nullable(),
  raisedFor: z.enum(SNAG_RAISED_FOR),
  boqItemId: uuid.nullable(),
  /** The company that has to fix it. */
  partyId: uuid.nullable(),
  /** The person who follows it up and gets the task. */
  assigneeId: uuid.nullable(),
  /** Expected date of closure. */
  dueDate: isoDate.nullable(),
};

export const snagInput = z.object({
  title: snagFields.title,
  description: snagFields.description.optional(),
  locationNodeId: snagFields.locationNodeId,
  spot: snagFields.spot.optional(),
  raisedFor: snagFields.raisedFor.default("own"),
  boqItemId: snagFields.boqItemId.optional(),
  partyId: snagFields.partyId.optional(),
  assigneeId: snagFields.assigneeId.optional(),
  dueDate: snagFields.dueDate.optional(),
});
export type SnagInput = z.infer<typeof snagInput>;

export const snagUpdateInput = z
  .object(snagFields)
  .partial()
  .refine((s) => Object.values(s).some((v) => v !== undefined), "Change at least one thing");
export type SnagUpdateInput = z.infer<typeof snagUpdateInput>;

export const snagResolveInput = z.object({
  resolution: z.enum(SNAG_RESOLUTIONS),
  /** What was done, why it is not a defect, or why it is late. */
  remarks: z.string().trim().min(3, "Say what was done").max(2000),
});
export type SnagResolveInput = z.infer<typeof snagResolveInput>;

/** Who checks a fix: someone on the project who may close snags, never the person who recorded the fix. */
export const snagCheckerInput = z.object({ checkerId: uuid });

/** Days a checker has to check a fix before they are reminded, counted from the day it is marked fixed. */
export const SNAG_CHECK_DAYS = 3;

export const snagCloseInput = z.object({ note: z.string().trim().max(2000).optional() });
export const snagSendBackInput = z.object({ note: z.string().trim().min(3, "Say what still needs doing").max(2000) });

/** Photos of one side of a snag, step 1 of an upload (ADR 0008). */
export const snagPhotoUploadInput = z.object({ stage: z.enum(SNAG_PHOTO_STAGES), files: mediaUploadInput.shape.files });
export type SnagPhotoUploadInput = z.infer<typeof snagPhotoUploadInput>;

export const snagFilter = z.object({ status: z.enum(SNAG_STATUSES).optional(), partyId: uuid.optional() });
export type SnagFilter = z.infer<typeof snagFilter>;

export const SNAG_REPORT_FORMATS = ["pdf", "xlsx"] as const;
export type SnagReportFormat = (typeof SNAG_REPORT_FORMATS)[number];
