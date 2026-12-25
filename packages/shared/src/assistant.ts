/** Cortex Analyst, the read-only assistant (ADR 0044): what the web app and the API say to each other. */
import { z } from "zod";

export const ASSISTANT_QUESTION_MAX = 2000;
export const ASSISTANT_HISTORY_MAX = 12;

export const ASSISTANT_MODEL_TIERS = ["fast", "strong"] as const;
export type AssistantModelTier = (typeof ASSISTANT_MODEL_TIERS)[number];
/** The model names behind the two tiers, for the person choosing; null while no language model is set up. */
export type AssistantModels = Record<AssistantModelTier, string> | null;

export const assistantInput = z.object({
  message: z.string().trim().min(1).max(ASSISTANT_QUESTION_MAX),
  /** The turns before this one, oldest first. Only wording for the model: it grants nothing. */
  history: z
    .array(z.object({ role: z.enum(["user", "model"]), text: z.string().max(4000) }))
    .max(ASSISTANT_HISTORY_MAX)
    .default([]),
  /** The project on screen, which "this project" means. Access to it is checked like any other. */
  projectId: z.uuid().optional(),
  /** Use this model for the whole question; without it the fast one decides what to read and the strong one explains. */
  model: z.enum(ASSISTANT_MODEL_TIERS).optional(),
});
export type AssistantInput = z.infer<typeof assistantInput>;
export type AssistantTurn = AssistantInput["history"][number];

/** What came back: an answer, questions back, a refusal (out of scope), or a failure. */
export type AssistantAction = "answer" | "clarify" | "refuse" | "error";

/** A full result, for the browser to show and download. */
export interface AssistantTable {
  title: string;
  columns: string[];
  rows: (string | number | boolean | null)[][];
  /** False when the role may see these records but not export them. */
  canExport: boolean;
}

/** A site photo behind an answer. The browser fetches it as the person signed in, like on any other screen. */
export interface AssistantPhoto {
  projectId: string;
  id: string;
  caption: string;
}

export interface AssistantReply {
  action: Exclude<AssistantAction, "error">;
  message: string;
  questions: { question: string; options: string[] }[];
  tables: AssistantTable[];
  photos: AssistantPhoto[];
  /** Figures in the answer that were not found in the records read: a caution, not a verdict. */
  unverified: string[];
}

/** A reply as plain text, with the questions asked back: for the turns sent along and for the history. */
export const assistantReplyText = (r: Pick<AssistantReply, "message" | "questions">) =>
  [r.message, ...r.questions.map((q) => (q.options.length ? `${q.question} (${q.options.join(", ")})` : q.question))].filter(Boolean).join("\n");

/** What the server is doing, streamed while a question is worked on. */
export type AssistantStage = "thinking" | "querying" | "explaining";

/** One read operation of an answer. */
export interface AssistantStep {
  op: string;
  args: unknown;
  ok: boolean;
  rows: number;
  ms: number;
}

/** One request to the model: 200 when it answered, else the refusal (429 or 503 busy, 408 timed out, 0 unreachable). */
export interface AssistantCall {
  model: string;
  status: number;
  promptTokens: number;
  outputTokens: number;
  thinkingTokens: number;
  ms: number;
}

/** A question kept in the history. */
export interface AssistantRecord {
  id: string;
  askedAt: string;
  askedBy: string | null;
  question: string;
  action: AssistantAction;
  answer: string;
  intent: string | null;
  steps: AssistantStep[];
  knowledge: string[];
  calls: AssistantCall[];
  unverified: string[];
  tokens: number;
  ms: number;
}
