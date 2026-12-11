/**
 * Object key layout (ADR 0008). Everything of a project sits under one prefix, so a project's files can be removed
 * together. Keys are built only from server-generated ids.
 *
 *   {tenantId}/{projectId}/media/{mediaId}/original.jpg | thumb.webp | preview.webp
 */
export const projectPrefix = (tenantId: string, projectId: string) => `${tenantId}/${projectId}/`;
export const mediaPrefix = (tenantId: string, projectId: string, mediaId: string) => `${projectPrefix(tenantId, projectId)}media/${mediaId}/`;
