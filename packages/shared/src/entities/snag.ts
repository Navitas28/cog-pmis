import { SNAG_RAISED_FOR, SNAG_RESOLUTION_NAMES, SNAG_RESOLUTIONS, SNAG_STATUS_NAMES, SNAG_STATUSES } from "../snags.js";
import type { ExportDefinition } from "./definition.js";

/**
 * The snag list as an Excel sheet (domain model 15.1, ADR 0033). Export only: snags are raised on a screen with photos,
 * never imported, so this has no entity key and is not in ENTITY_DEFINITIONS. Rows are made by the snag report from the
 * snag list, with dates as the site's calendar days. No snag field is sensitive; a field that becomes one takes a
 * `sensitivity` here and the sheet leaves its column out for roles without it (ADR 0019).
 */
export const SNAG_EXPORT_DEFINITION: ExportDefinition = {
  title: "{snag:many}",
  fields: [
    { key: "code", label: "No.", type: "text", source: "system", width: 10 },
    { key: "title", label: "Title", type: "text", source: "input", width: 36 },
    { key: "description", label: "Description", type: "text", source: "input", width: 44 },
    { key: "locationName", label: "{location}", type: "text", source: "input", width: 30 },
    { key: "spot", label: "Exact spot", type: "text", source: "input", width: 22 },
    { key: "raisedFor", label: "Raised for", type: "enum", allowed: SNAG_RAISED_FOR, valueLabels: { own: "Own team" }, source: "input", width: 14 },
    { key: "partyName", label: "Company", type: "text", source: "input", width: 24 },
    { key: "assigneeName", label: "Assignee", type: "text", source: "input", width: 18 },
    { key: "createdByName", label: "Raised by", type: "text", source: "system", width: 18 },
    { key: "createdOn", label: "Raised on", type: "date", source: "system", width: 13 },
    { key: "dueDate", label: "Expected closure", type: "date", source: "input", width: 16 },
    { key: "status", label: "Status", type: "enum", allowed: SNAG_STATUSES, valueLabels: SNAG_STATUS_NAMES, source: "system", width: 18 },
    { key: "overdue", label: "Overdue", type: "boolean", source: "system", width: 9 },
    { key: "resolution", label: "Resolution", type: "enum", allowed: SNAG_RESOLUTIONS, valueLabels: SNAG_RESOLUTION_NAMES, source: "system", width: 14 },
    { key: "resolvedOn", label: "Resolution date", type: "date", source: "system", width: 15 },
    { key: "resolutionRemarks", label: "Resolution remarks", type: "text", source: "system", width: 40 },
    { key: "checkerName", label: "To be checked by", type: "text", source: "system", width: 18 },
    { key: "closedByName", label: "Closed by", type: "text", source: "system", width: 18 },
    { key: "closedOn", label: "Closed on", type: "date", source: "system", width: 13 },
    { key: "photoCount", label: "Photos", type: "integer", source: "system", width: 8 },
  ],
};
