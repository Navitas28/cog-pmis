/** Design files as the API returns them (domain model 16, ADR 0035). */
import type { DesignEventKind, DesignStage, DesignStatus } from "@pmis/shared";

interface Named {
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
  inline: boolean;
  note: string | null;
  uploadedBy: Named | null;
  uploadedAt: string;
  reviewedBy: Named | null;
  reviewedAt: string | null;
  decidedBy: Named | null;
  decidedAt: string | null;
  decisionNote: string | null;
}

export interface DesignFileRights {
  newVersion: boolean;
  edit: boolean;
  delete: boolean;
  review: boolean;
  approve: boolean;
  reject: boolean;
  clientReject: boolean;
}

export interface DesignFile {
  id: string;
  number: number;
  code: string;
  name: string;
  fileType: string | null;
  folderId: string;
  status: DesignStatus;
  latest: DesignVersion;
  versions: DesignVersion[];
  rights: DesignFileRights;
}

export interface DesignFileDetail extends DesignFile {
  folderName: string;
  events: { id: string; kind: DesignEventKind; version: number; note: string | null; actorName: string | null; createdAt: string }[];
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
    history: { kind: "frozen" | "reopened"; at: string; by: string | null; note: string | null }[];
    blockedBecause: string | null;
  };
  counts: Record<DesignStatus, number>;
  folders: DesignFolder[];
  files: DesignFile[];
  rights: { upload: boolean; folders: boolean; freeze: boolean; reopen: boolean };
}
