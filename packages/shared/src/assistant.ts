/** Cortex Analyst, the read-only assistant (ADR 0044): what the web app and the API say to each other. */
import { z } from "zod";

export const ASSISTANT_QUESTION_MAX = 2000;
export const ASSISTANT_HISTORY_MAX = 12;

export const ASSISTANT_MODEL_TIERS = ["fast", "strong"] as const;
export type AssistantModelTier = (typeof ASSISTANT_MODEL_TIERS)[number];
/**
 * The language models a person can choose, by their Gemini API names. Fast ones decide what to read, strong ones explain.
 * Auto tries the models of a step's tier first, in this order, then the rest; one over its limit is passed over.
 */
export const ASSISTANT_MODELS = [
  { id: "gemini-3.5-flash-lite", label: "Gemini 3.5 Flash Lite", tier: "fast" },
  { id: "gemini-3.8-flash", label: "Gemini 3.8 Flash", tier: "strong" },
  { id: "gemini-3.6-flash", label: "Gemini 3.6 Flash", tier: "strong" },
  { id: "gemini-3.5-flash", label: "Gemini 3.5 Flash", tier: "strong" },
  { id: "gemini-helium", label: "Gemini Helium", tier: "strong" },
  { id: "gemini-4-hydrogen", label: "Gemini 4 Hydrogen", tier: "strong" },
] as const satisfies readonly { id: string; label: string; tier: AssistantModelTier }[];
export type AssistantModel = (typeof ASSISTANT_MODELS)[number];
export type AssistantModelId = AssistantModel["id"];
export const ASSISTANT_MODEL_IDS = ASSISTANT_MODELS.map((m) => m.id) as [AssistantModelId, ...AssistantModelId[]];
/** The models to choose from; null while no language model is set up. */
export type AssistantModels = readonly AssistantModel[] | null;

/** One turn of a conversation as the model reads it. */
export interface AssistantTurn {
  role: "user" | "model";
  text: string;
}

export const assistantInput = z.object({
  message: z.string().trim().min(1).max(ASSISTANT_QUESTION_MAX),
  /** The conversation this question carries on (ADR 0045); a new one is started without it. Its turns are read from it, never sent. */
  conversationId: z.uuid().optional(),
  /** The options chosen for questions asked back, which the message answers: shown instead of it when the chat is opened again. */
  answers: z
    .array(z.object({ question: z.string().max(500), answer: z.string().max(500) }))
    .max(3)
    .optional(),
  /** The project on screen, which "this project" means. Access to it is checked like any other. */
  projectId: z.uuid().optional(),
  /** Ask this model first for the whole question; without it each step picks by its tier. Either way a model over its limit hands over. */
  model: z.enum(ASSISTANT_MODEL_IDS).optional(),
});
export type AssistantInput = z.infer<typeof assistantInput>;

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
  /** The answer was given with rights the person has lost since (a project, a field, an action): it is left out. */
  hidden?: boolean;
}

/** A conversation in the list of a person's own (ADR 0045). */
export interface AssistantConversation {
  id: string;
  title: string;
  projectId: string | null;
  createdAt: string;
  lastQuestionAt: string;
}

/** One message of a conversation opened again. A reply given with rights the person has lost since is hidden. */
export type AssistantMessage =
  | { id: string; from: "user"; text: string; answers: { question: string; answer: string }[] | null }
  | { id: string; from: "bot"; reply: AssistantReply; hidden: boolean }
  | { id: string; from: "error"; text: string };

/** What the questions took, in total and per model. */
export function assistantUsage(records: Pick<AssistantRecord, "action" | "calls" | "tokens" | "ms">[]) {
  const models = new Map<string, { model: string; requests: number; failed: number; read: number; written: number }>();
  for (const c of records.flatMap((r) => r.calls)) {
    const m = models.get(c.model) ?? { model: c.model, requests: 0, failed: 0, read: 0, written: 0 };
    models.set(c.model, { ...m, requests: m.requests + 1, failed: m.failed + (c.status === 200 ? 0 : 1), read: m.read + c.promptTokens, written: m.written + c.outputTokens + c.thinkingTokens });
  }
  return {
    questions: records.length,
    failed: records.filter((r) => r.action === "error").length,
    free: records.filter((r) => r.action !== "error" && !r.calls.length).length,
    tokens: records.reduce((n, r) => n + r.tokens, 0),
    averageSeconds: records.length ? records.reduce((n, r) => n + r.ms, 0) / records.length / 1000 : 0,
    models: [...models.values()],
  };
}
export type AssistantUsage = ReturnType<typeof assistantUsage>;

