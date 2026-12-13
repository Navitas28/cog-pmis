import { z } from "zod";

/**
 * Pairing a BOQ file with draft BOQ items whose codes differ (plan C7, shortcut 91): after a project import the drafts
 * carry the schedule's outline numbers, the contract BOQ its own codes. The dry run of a BOQ import proposes pairs;
 * people confirm or change them, and the confirmed pairs are applied by the next dry run and the commit.
 */

/** A row of the file, by its code. */
export interface BoqPairingFileRow {
  key: string;
  rowNumber: number;
  code: string;
  name: string;
  parentKey: string | null;
  unit: string | null;
  quantity: string | null;
  rate: string | null;
}

/** A draft item of the project's BOQ. */
export interface BoqPairingDraft {
  id: string;
  code: string;
  name: string;
  parentId: string | null;
  isLeaf: boolean;
}

export const BOQ_PAIR_SOURCES = ["manual", "code", "name"] as const;
/** How a pair was made: by hand, by the same code, or by name similarity. */
export type BoqPairSource = (typeof BOQ_PAIR_SOURCES)[number];

export interface BoqPair {
  fileKey: string;
  draftId: string;
  by: BoqPairSource;
  /** 0 to 1; 1 for the same code. */
  score: number;
  reasons: string[];
  /** Saved on the batch, so the dry run and the commit apply it. Pairs by code always apply. */
  confirmed: boolean;
}

export interface BoqPairingView {
  batchId: string;
  file: BoqPairingFileRow[];
  drafts: BoqPairingDraft[];
  /** Pairs that apply (by code, confirmed) and pairs proposed by name, one to one. */
  pairs: BoqPair[];
  /** Rows left unpaired because candidates tied on the best score. */
  ambiguous: { fileKey: string; draftIds: string[]; score: number }[];
  /** File rows in no pair: they become new items. */
  unpairedFile: string[];
  /** Draft items in no pair: they stay drafts. */
  unpairedDrafts: string[];
  counts: { code: number; confirmed: number; proposed: number; unpairedFile: number; unpairedDrafts: number };
}

/** The pairs people confirm, replacing the saved ones: a file row's code and a draft item's id. */
export const boqPairsInput = z.object({
  pairs: z
    .array(z.object({ key: z.string().trim().min(1).max(500), recordId: z.string().uuid() }))
    .max(20_000),
});
export type BoqPairsInput = z.infer<typeof boqPairsInput>;
