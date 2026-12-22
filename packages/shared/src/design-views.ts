/** Design files as the API returns them (domain model 16, ADR 0035). */
import type { DerivationView } from "./cad-drawing.js";
import type { DesignEventKind, DesignStage, DesignStatus } from "./design.js";

/** A person as the design screens name them. */
export interface Named {
  id: string;
  name: string;
}

export interface DesignVersion {
  id: string;
  version: number;
  status: DesignStatus;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  /** Shown in the browser (PDF and photos), rather than downloaded. */
  inline: boolean;
  note: string | null;
  uploadedBy: Named | null;
  uploadedAt: string;
  reviewedBy: Named | null;
  reviewedAt: string | null;
  decidedBy: Named | null;
  decidedAt: string | null;
  decisionNote: string | null;
  /** What the server made of a DWG or DXF (ADR 0037); null for other files. */
  derivation: DerivationView | null;
}

/** What the caller may do with one file now, so screens offer only that. */
export interface DesignFileRights {
  newVersion: boolean;
  edit: boolean;
  delete: boolean;
  review: boolean;
  approve: boolean;
  reject: boolean;
  clientReject: boolean;
  /** Link the file to locations: needs design edit, and is allowed while the design is frozen. */
  link: boolean;
}

export interface DesignFile {
  id: string;
  number: number;
  code: string;
  name: string;
  fileType: string | null;
  folderId: string;
  /** The latest version's status. */
  status: DesignStatus;
  latest: DesignVersion;
  /** Every version, newest first, the latest included. */
  versions: DesignVersion[];
  rights: DesignFileRights;
}

export interface DesignFolder {
  id: string;
  name: string;
  parentId: string | null;
  position: number;
}

export interface DesignOverview {
  stage: {
    status: DesignStage;
    frozenAt: string | null;
    frozenBy: Named | null;
    /** Freezes and reopenings, oldest first. */
    history: { kind: "frozen" | "reopened"; at: string; by: string | null; note: string | null }[];
    /** Why the design cannot be frozen now, or null when it can. */
    blockedBecause: string | null;
  };
  counts: Record<DesignStatus, number>;
  folders: DesignFolder[];
  files: DesignFile[];
  rights: { upload: boolean; folders: boolean; freeze: boolean; reopen: boolean };
}

/** A location a file is linked to. */
export interface DesignNodeRef {
  id: string;
  name: string;
  code: string;
  nodeType: string;
}

/** A file as a location lists it: the latest version, and which of the locations at or below it the file is linked to. */
export interface DesignNodeFile {
  id: string;
  number: number;
  code: string;
  name: string;
  status: DesignStatus;
  latestVersionId: string;
  fileName: string;
  hasThumbnail: boolean;
  linkedTo: DesignNodeRef[];
}

export interface DesignFileDetail extends DesignFile {
  folderName: string;
  /** The locations this file is linked to. */
  nodes: DesignNodeRef[];
  events: { id: string; kind: DesignEventKind; version: number; note: string | null; actorName: string | null; createdAt: string }[];
}
