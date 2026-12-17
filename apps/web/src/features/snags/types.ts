/** Snags as the API returns them (domain model 15.1). */
import type { MediaSummary, SnagEventKind, SnagPhotoStage, SnagRaisedFor, SnagResolution, SnagStatus } from "@pmis/shared";

interface Named {
  id: string;
  name: string;
}

export interface SnagRow {
  id: string;
  number: number;
  code: string;
  title: string;
  description: string | null;
  status: SnagStatus;
  resolution: SnagResolution | null;
  resolutionRemarks: string | null;
  raisedFor: SnagRaisedFor;
  locationNodeId: string;
  locationName: string;
  spot: string | null;
  party: Named | null;
  assignee: Named | null;
  dueDate: string | null;
  overdue: boolean;
  createdBy: Named | null;
  createdAt: string;
  resolvedBy: Named | null;
  resolvedAt: string | null;
  /** Who has the task to check the fix, while it is marked fixed. */
  checker: Named | null;
  closedBy: Named | null;
  closedAt: string | null;
  photoId: string | null;
  photoCount: number;
}

export interface SnagList {
  summary: { total: number; open: number; resolved: number; closed: number; overdue: number };
  snags: SnagRow[];
}

export interface SnagDetail extends SnagRow {
  boqItem: { id: string; code: string; name: string } | null;
  photos: Record<SnagPhotoStage, MediaSummary[]>;
  events: { id: string; kind: SnagEventKind; note: string | null; actorName: string | null; createdAt: string }[];
  rights: { edit: boolean; resolve: boolean; close: boolean; sendBack: boolean; delete: boolean; changeChecker: boolean };
}

export interface SnagOptions {
  people: Named[];
  /** Who may close snags, so may be given the check of a fix. */
  checkers: Named[];
  parties: Named[];
  /** In tree order. */
  locations: { id: string; name: string; depth: number }[];
  boqItems: { id: string; code: string; name: string }[];
}
