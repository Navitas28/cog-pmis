/**
 * Statutory approvals (domain model 16.1, ADR 0044): the government approvals and NOCs a project needs, and the
 * documents behind each, verified by a second person. Shared by the API and the web app.
 */
import { z } from "zod";
import { isoDate } from "./billing.js";

/**
 * Where an approval stands with its authority. Follows its documents (not submitted, submitted, in review) until the
 * authority answers; approved and rejected are set by people (ADR 0044).
 */
export const STATUTORY_APPROVAL_STATUSES = ["not_due", "not_submitted", "submitted", "in_review", "approved", "rejected"] as const;
export type StatutoryApprovalStatus = (typeof STATUTORY_APPROVAL_STATUSES)[number];
export const STATUTORY_APPROVAL_STATUS_NAMES: Record<StatutoryApprovalStatus, string> = {
  not_due: "Not due",
  not_submitted: "Not submitted",
  submitted: "Submitted",
  in_review: "In review",
  approved: "Approved",
  rejected: "Rejected",
};

/** What a document is: sent to the authority (application, supporting) or received from it (authority letter). */
export const STATUTORY_DOCUMENT_KINDS = ["application", "supporting", "authority_letter", "other"] as const;
export type StatutoryDocumentKind = (typeof STATUTORY_DOCUMENT_KINDS)[number];
export const STATUTORY_DOCUMENT_KIND_NAMES: Record<StatutoryDocumentKind, string> = {
  application: "Application",
  supporting: "Supporting document",
  authority_letter: "Authority letter / NOC",
  other: "Other",
};

/**
 * uploading: a signed upload link was issued and the bytes are not checked yet (hidden from lists);
 * submitted: checked and waiting for a second person; verified or rejected: decided, by whom and when is kept.
 */
export const STATUTORY_DOCUMENT_STATUSES = ["uploading", "submitted", "verified", "rejected"] as const;
export type StatutoryDocumentStatus = (typeof STATUTORY_DOCUMENT_STATUSES)[number];
export const STATUTORY_DOCUMENT_STATUS_NAMES: Record<StatutoryDocumentStatus, string> = {
  uploading: "Uploading",
  submitted: "Waiting for verification",
  verified: "Verified",
  rejected: "Rejected",
};

/**
 * What statutory notifications point at (`notifications.entity_type`). Not comment records, so not in ENTITY_TYPES;
 * the web opens them on the statutory approvals screen.
 */
export const STATUTORY_APPROVAL_ENTITY = "statutory_approval";
export const STATUTORY_DOCUMENT_ENTITY = "statutory_document";

export const STATUTORY_DOC_MIME_TYPES = ["application/pdf", "image/jpeg", "image/png", "image/webp"] as const;
export type StatutoryDocMimeType = (typeof STATUTORY_DOC_MIME_TYPES)[number];
export const MAX_STATUTORY_DOC_BYTES = 25 * 1024 * 1024;
export const STATUTORY_DOC_EXTENSIONS: Record<StatutoryDocMimeType, string> = {
  "application/pdf": ".pdf",
  "image/jpeg": ".jpg",
  "image/png": ".png",
  "image/webp": ".webp",
};

const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .transform((s) => (s === "" ? null : s))
    .nullable();

const approvalFields = {
  name: z.string().trim().min(1, "Enter the approval").max(200),
  authority: z.string().trim().min(1, "Enter the authority").max(200),
  status: z.enum(STATUTORY_APPROVAL_STATUSES),
  dueDate: isoDate.nullable(),
  note: optionalText(1000),
  referenceNo: optionalText(100),
  approvedOn: isoDate.nullable(),
  validUntil: isoDate.nullable(),
};

export const statutoryApprovalInput = z.object({
  ...approvalFields,
  status: approvalFields.status.default("not_submitted"),
  dueDate: approvalFields.dueDate.default(null),
  note: approvalFields.note.default(null),
  referenceNo: approvalFields.referenceNo.default(null),
  approvedOn: approvalFields.approvedOn.default(null),
  validUntil: approvalFields.validUntil.default(null),
});
export type StatutoryApprovalInput = z.infer<typeof statutoryApprovalInput>;

export const statutoryApprovalUpdateInput = z
  .object(approvalFields)
  .partial()
  .refine((v) => Object.values(v).some((x) => x !== undefined), "Change at least one thing");
export type StatutoryApprovalUpdateInput = z.infer<typeof statutoryApprovalUpdateInput>;

/** Step 1 of a document upload: ask for a signed link, then PUT the file with the returned headers. */
export const statutoryDocumentUploadInput = z.object({
  kind: z.enum(STATUTORY_DOCUMENT_KINDS),
  fileName: z.string().trim().min(1).max(200),
  size: z.number().int().positive().max(MAX_STATUTORY_DOC_BYTES, "Documents can be at most 25 MB"),
  contentType: z.enum(STATUTORY_DOC_MIME_TYPES, { message: "Use a PDF, JPEG, PNG or WebP file" }),
  /** The authority's number for this document, such as an inward or acknowledgement number. */
  referenceNo: optionalText(100).default(null),
  /** The rejected document this one replaces. */
  replacesId: z.string().uuid().nullable().default(null),
});
export type StatutoryDocumentUploadInput = z.infer<typeof statutoryDocumentUploadInput>;

export const statutoryVerifyInput = z.object({ comment: optionalText(1000).default(null) });
export type StatutoryVerifyInput = z.infer<typeof statutoryVerifyInput>;

export const statutoryRejectInput = z.object({ comment: z.string().trim().min(1, "Say why the document is rejected").max(1000) });
export type StatutoryRejectInput = z.infer<typeof statutoryRejectInput>;

export interface StatutoryApproval {
  id: string;
  name: string;
  authority: string;
  status: StatutoryApprovalStatus;
  dueDate: string | null;
  note: string | null;
  referenceNo: string | null;
  approvedOn: string | null;
  validUntil: string | null;
  sortOrder: number;
  /** Documents by status, uploads in progress left out. */
  documents: { submitted: number; verified: number; rejected: number };
  updatedAt: string;
}

export interface StatutoryDocument {
  id: string;
  approvalId: string;
  kind: StatutoryDocumentKind;
  referenceNo: string | null;
  fileName: string;
  contentType: string;
  sizeBytes: number;
  status: Exclude<StatutoryDocumentStatus, "uploading">;
  uploadedBy: { id: string; name: string } | null;
  uploadedAt: string | null;
  reviewedBy: { id: string; name: string } | null;
  reviewedAt: string | null;
  reviewComment: string | null;
  replacesId: string | null;
  /** The document uploaded in place of this rejected one; a replaced document is settled. */
  replacedBy: { id: string; fileName: string } | null;
}
