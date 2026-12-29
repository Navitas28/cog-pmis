/**
 * Object key layout (ADR 0008). Everything of a project sits under one prefix, so a project's files can be removed
 * together. Keys are built only from server-generated ids.
 *
 *   {tenantId}/{projectId}/media/{mediaId}/original.jpg | thumb.webp | preview.webp
 *   {tenantId}/{projectId}/imports/{batchId}/source.xlsx, and {tenantId}/tenant/imports/{batchId}/... for tenant records
 */
export const projectPrefix = (tenantId: string, projectId: string) => `${tenantId}/${projectId}/`;
export const mediaPrefix = (tenantId: string, projectId: string, mediaId: string) => `${projectPrefix(tenantId, projectId)}media/${mediaId}/`;

/** One design file version (ADR 0043): `{tenantId}/{projectId}/design/{versionId}/{file name}`. The name is cleaned; ids are server-made. */
/** Everything design files of one project keep in storage: one sub-folder per version. */
export const designPrefix = (tenantId: string, projectId: string) => `${projectPrefix(tenantId, projectId)}design/`;
export const designVersionPrefix = (tenantId: string, projectId: string, versionId: string) => `${projectPrefix(tenantId, projectId)}design/${versionId}/`;
export const designVersionKey = (tenantId: string, projectId: string, versionId: string, fileName: string) =>
  `${designVersionPrefix(tenantId, projectId, versionId)}${fileName.replace(/[^A-Za-z0-9._-]+/g, "_").slice(-120) || "file"}`;

/** What the server derives from a version (ADR 0037), beside it: `.../{versionId}/derived/{file}`. Removed with the version's prefix. */
export const DERIVED_FILES = { converted_dxf: "converted.dxf", drawing: "drawing.v1.json.gz", thumbnail: "thumbnail.png" } as const;
export const designDerivedKey = (tenantId: string, projectId: string, versionId: string, kind: keyof typeof DERIVED_FILES) =>
  `${designVersionPrefix(tenantId, projectId, versionId)}derived/${DERIVED_FILES[kind]}`;

/**
 * An imported file (domain model 20.2): `{tenantId}/{projectId}/imports/{batchId}/source.xlsx`, or for tenant records
 * (parties) `{tenantId}/tenant/imports/{batchId}/source.xlsx`.
 */
export const importFileKey = (tenantId: string, projectId: string | null, batchId: string, ext: string) =>
  `${projectId ? projectPrefix(tenantId, projectId) : `${tenantId}/tenant/`}imports/${batchId}/source${ext}`;

/**
 * A project import's files (ADR 0026), kept before the project exists: `{tenantId}/tenant/project-imports/{importId}/`
 * with the uploaded schedule as `source{ext}` and the converted schedule document as `schedule.json`.
 */
export const projectImportFileKey = (tenantId: string, importId: string, file: "schedule.json" | `source${string}`) => `${tenantId}/tenant/project-imports/${importId}/${file}`;

/** What a reader's prepare step made of an imported file (a converted schedule document), beside it: `.../read.json`. */
export const importReadKey = (fileKey: string) => `${fileKey.slice(0, fileKey.lastIndexOf("/") + 1)}read.json`;

/** Folder of one statutory approval's documents (domain model 16.2): removed whole when the approval is deleted. */
export const statutoryApprovalPrefix = (tenantId: string, projectId: string, approvalId: string) => `${projectPrefix(tenantId, projectId)}statutory/${approvalId}/`;
/** One statutory document's bytes; `ext` such as ".pdf". */
export const statutoryDocumentKey = (tenantId: string, projectId: string, approvalId: string, documentId: string, ext: string) =>
  `${statutoryApprovalPrefix(tenantId, projectId, approvalId)}${documentId}/source${ext}`;
/**
 * Where the browser uploads a statutory document. Completing the upload copies it to the document's own key, which no
 * signed link ever writes to, so the file kept as evidence cannot be replaced afterwards.
 */
export const statutoryUploadKey = (tenantId: string, projectId: string, approvalId: string, documentId: string, ext: string) =>
  `${statutoryApprovalPrefix(tenantId, projectId, approvalId)}${documentId}/upload${ext}`;
