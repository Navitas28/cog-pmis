import type { AssistantCall, AssistantModelId, AssistantModelTier } from "@pmis/shared";

export interface LlmTurn {
  role: "user" | "model";
  text: string;
}

export interface LlmRequest {
  /** fast decides what to do; strong explains results. */
  tier: AssistantModelTier;
  /** The person's choice: asked first, the others only when it is over its limit or fails. */
  model?: AssistantModelId;
  /** The person is waiting on a small step: when no text comes soon, ask the other model instead. */
  quick?: boolean;
  system: string;
  turns: LlmTurn[];
  /** The JSON shape the reply must have. */
  schema: object;
  /** Given each new piece of the reply as it arrives; true when part of it reached the person's screen. */
  onChunk: (text: string) => boolean | void;
  signal?: AbortSignal;
  /** Every request made is added here, refused ones too, as it happens. */
  calls: AssistantCall[];
}

/** The language model behind the assistant: a port, so the provider can change and tests never reach one. */
export abstract class Llm {
  /** False without a key: known questions still answer, others say the assistant is not set up. */
  abstract readonly configured: boolean;
  /** The whole reply text. Throws when no model answers. */
  abstract generate(request: LlmRequest): Promise<string>;
}
