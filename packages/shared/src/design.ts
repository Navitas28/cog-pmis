/**
 * Design contracts (domain model 16, ADR 0043): drawings and specifications as files in folders, each a chain of
 * versions with a review status, ending in a freeze of the whole design. Shared by the API and the web app.
 */
import { z } from "zod";
import { inSentence } from "./labels.js";

/** Resolves a label key to the words this company uses (`useLabels` in the web app). */
export type DesignLabeler = (key: string) => string;

/** Status of one version. Review is optional; client rejection follows an approval. */
export const DESIGN_STATUSES = ["draft", "reviewed", "approved", "rejected", "client_rejected"] as const;
export type DesignStatus = (typeof DESIGN_STATUSES)[number];
/** The words for a status; the customer's rejection names the customer as this company does. */
export const designStatusName = (status: DesignStatus, L: DesignLabeler): string =>
  ({ draft: "Draft", reviewed: "Reviewed", approved: "Approved", rejected: "Rejected", client_rejected: `${L("customer")} rejected` })[status];

/** Where the design as a whole stands: nothing yet, files under review, or frozen. */
export const DESIGN_STAGES = ["pending", "in_review", "frozen"] as const;
export type DesignStage = (typeof DESIGN_STAGES)[number];
export const designStageName = (stage: DesignStage, L: DesignLabeler): string => `${L("design")} ${{ pending: "pending", in_review: "review", frozen: "frozen" }[stage]}`;

/** What a design event reads as in the history of a file. */
export const designEventName = (kind: DesignEventKind, L: DesignLabeler): string =>
  ({
    uploaded: "Uploaded",
    new_version: "New version uploaded",
    reviewed: "Marked reviewed",
    approved: "Approved",
    rejected: "Rejected",
    client_rejected: `Rejected by the ${inSentence(L("customer"))}`,
    edited: "Details changed",
    linked: `Linked to a ${inSentence(L("location"))}`,
    unlinked: `Unlinked from a ${inSentence(L("location"))}`,
  })[kind];

export const DESIGN_EVENT_KINDS = ["uploaded", "new_version", "reviewed", "approved", "rejected", "client_rejected", "edited", "linked", "unlinked"] as const;
export type DesignEventKind = (typeof DESIGN_EVENT_KINDS)[number];

export const designCode = (number: number) => `DSG-${String(number).padStart(3, "0")}`;

/** Suggestions for the type of a file; a type is free text, so a company can use its own words. */
export const DESIGN_FILE_TYPE_SUGGESTIONS = ["Drawing", "CAD file", "Layout", "Specification", "3D model", "Calculation", "Report", "Other"] as const;

export const MAX_DESIGN_FILE_BYTES = 100 * 1024 * 1024;

/**
 * What can be uploaded, by extension. The content type is taken from here, never from the browser, so a file cannot
 * claim to be a web page. Only the ones marked inline are shown in the browser; the rest download.
 */
export const DESIGN_FILE_TYPES: Record<string, { mime: string; inline?: boolean }> = {
  pdf: { mime: "application/pdf", inline: true },
  png: { mime: "image/png", inline: true },
  jpg: { mime: "image/jpeg", inline: true },
  jpeg: { mime: "image/jpeg", inline: true },
  webp: { mime: "image/webp", inline: true },
  dwg: { mime: "application/acad" },
  dxf: { mime: "application/dxf" },
  rvt: { mime: "application/octet-stream" },
  ifc: { mime: "application/x-step" },
  skp: { mime: "application/octet-stream" },
  "3dm": { mime: "application/octet-stream" },
  doc: { mime: "application/msword" },
  docx: { mime: "application/vnd.openxmlformats-officedocument.wordprocessingml.document" },
  xls: { mime: "application/vnd.ms-excel" },
  xlsx: { mime: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" },
  ppt: { mime: "application/vnd.ms-powerpoint" },
  pptx: { mime: "application/vnd.openxmlformats-officedocument.presentationml.presentation" },
  csv: { mime: "text/csv" },
  txt: { mime: "text/plain" },
  zip: { mime: "application/zip" },
};

export const designExtension = (fileName: string) => (/\.([A-Za-z0-9]+)$/.exec(fileName)?.[1] ?? "").toLowerCase();

/** Why a file cannot be uploaded, or null. Checked before anything is sent, and again by the API. */
export function designFileProblem(file: { fileName: string; size: number }): string | null {
  if (!DESIGN_FILE_TYPES[designExtension(file.fileName)]) return `${file.fileName}: this kind of file is not accepted (${Object.keys(DESIGN_FILE_TYPES).join(", ")})`;
  if (file.size <= 0) return `${file.fileName} is empty`;
  if (file.size > MAX_DESIGN_FILE_BYTES) return `${file.fileName} is larger than ${MAX_DESIGN_FILE_BYTES / 1024 / 1024} MB`;
  return null;
}

const uuid = z.string().uuid();
const name = z.string().trim().min(1, "Give it a name").max(120);

/** One file to upload, step 1 of an upload (as for photos, ADR 0008). */
export const designFileUpload = z.object({ fileName: z.string().trim().min(1).max(200), size: z.number().int().positive() }).superRefine((f, ctx) => {
  const problem = designFileProblem(f);
  if (problem) ctx.addIssue({ code: "custom", message: problem });
});

export const designFolderInput = z.object({ name, parentId: uuid.nullable().optional() });
export type DesignFolderInput = z.infer<typeof designFolderInput>;
export const designFolderUpdateInput = z.object({ name });

/** A new file: its first version and where it goes. The name defaults to the file name. */
export const designNewFileInput = z.object({
  folderId: uuid,
  name: name.optional(),
  fileType: z.string().trim().max(60).nullable().optional(),
  note: z.string().trim().max(2000).nullable().optional(),
  file: designFileUpload,
});
export type DesignNewFileInput = z.infer<typeof designNewFileInput>;

export const designNewVersionInput = z.object({ note: z.string().trim().max(2000).nullable().optional(), file: designFileUpload });
export type DesignNewVersionInput = z.infer<typeof designNewVersionInput>;

export const designFileUpdateInput = z
  .object({ name: name.optional(), fileType: z.string().trim().max(60).nullable().optional(), folderId: uuid.optional() })
  .refine((f) => Object.values(f).some((v) => v !== undefined), "Change at least one thing");
export type DesignFileUpdateInput = z.infer<typeof designFileUpdateInput>;

export const designDecisionInput = z.object({ note: z.string().trim().max(2000).optional() });
/** For a rejection, a client rejection and a reopening: the reason is required. */
export const designReasonInput = z.object({ note: z.string().trim().min(3, "Say why, in at least 3 characters").max(2000) });

/** Which locations a design file is linked to (ADR 0039 to come, plan slice 4): the whole list, replacing the old one. */
export const designNodesInput = z.object({ nodeIds: z.array(uuid).max(200) });
export type DesignNodesInput = z.infer<typeof designNodesInput>;
