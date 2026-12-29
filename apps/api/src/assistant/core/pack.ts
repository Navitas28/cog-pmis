import { HttpException } from "@nestjs/common";
/**
 * The seam between the assistant's core and what it knows (ADR 0044). The core plans, runs, checks and words answers
 * for any product; a pack brings the product: its read operations, its known questions and its handbook. The core
 * imports nothing from a pack.
 */
import type { AssistantPhoto, AssistantStep } from "@pmis/shared";
import type { ZodType } from "zod";
import type { Shape } from "./shape";

export type Row = Record<string, string | number | boolean | null>;

export interface OpResult {
  /** Names the result where it is shown as a table. */
  title: string;
  /** Every row found. The model reads the first ones, the browser gets them all. */
  rows: Row[];
  /** Column headings of the table, by row key and in order. */
  columns: Record<string, string>;
  /** Totals and other figures about the rows. */
  facts?: unknown;
  /** The photo of each row, in the same order, for the browser to show. The model only reads the rows. */
  photos?: AssistantPhoto[];
  /** False when the person may see these records but not export them. */
  canExport: boolean;
}

/** Something the assistant can read. There is no other way to data: what is not an operation cannot be asked for. */
export interface Operation<C> {
  /** For the model: arguments and when to use it. */
  describe: string;
  /** Keys its rows can have, so a plan can filter, sort and total them. */
  columns: string[];
  schema: ZodType;
  /** Whether this person may use it. The model is not told about the others, and they are refused if named. */
  allowed: (ctx: C) => boolean;
  run: (ctx: C, args: never) => Promise<OpResult>;
}

export interface Step {
  op: string;
  args: Record<string, unknown>;
  /** What to do with the rows once they are read. */
  shape?: Shape;
}

export interface Outcome extends AssistantStep {
  result?: OpResult;
  /** Why it failed, in words fit for the person. */
  error?: string;
}

/** A question recognised without a model: what to read for it, and how to word the answer. */
export interface Known<C> {
  id: string;
  /** The context it is asked in: a project named in the question counts as the one on screen. */
  ctx: C;
  /** Empty when the answer is not in the records but in the pack. */
  steps: Step[];
  /** Words the answer itself, so no model is asked at all. Left out when the results need reasoning. */
  say?: (results: OpResult[]) => string;
  /** Something is missing: asked back at once. The answer comes back as a line under the question: "Which one? This one". */
  ask?: { question: string; options: string[] };
}

export interface Pack<C> {
  operations: Record<string, Operation<C>>;
  /** The known question this is; null when any part of it is not understood, so it is never half answered. */
  known: (ctx: C, question: string) => Known<C> | null;
  /** The system prompt for a question, and the handbook sections that went into it. `context` is the question with the turns before it. */
  prompt: (ctx: C, context: string, operations: string) => { text: string; used: string[] };
}

/** A failure whose message may be shown to the person and to the model. */
export class AssistantError extends Error {}

/** What the API would tell the person on the screen itself is fit to say here too; anything else is only logged. */
export const isTold = (e: unknown): e is Error => e instanceof AssistantError || (e instanceof HttpException && e.getStatus() < 500);
