import { Logger } from "@nestjs/common";
import { ASSISTANT_MODELS, type AssistantCall, type AssistantModelTier } from "@pmis/shared";
import { AssistantError } from "../core/pack";
import { Llm, type LlmRequest } from "./llm";

export interface GeminiConfig {
  apiKey: string | null;
  /** In the order Auto tries them. */
  models: readonly { id: string; tier: AssistantModelTier }[];
}

/** GEMINI_API_KEY (secret; without it only known questions are answered). The models are the fixed list a person chooses from. */
export function geminiConfig(env: NodeJS.ProcessEnv = process.env): GeminiConfig {
  return { apiKey: env.GEMINI_API_KEY?.trim() || null, models: ASSISTANT_MODELS };
}

const BASE = "https://generativelanguage.googleapis.com/v1beta/models";
/** One request, and one reply with its retry on the other model. The largest models were seen to take 75 to 95 s. */
const TIMEOUT_MS = 120_000;
const DEADLINE_MS = 180_000;
/** How long a quick step waits for the first text; a small model took 7 s at most. */
const QUICK_MS = 15_000;
/** Thinking is paid out of the same ceiling, so it is set well clear of an answer's length. */
const MAX_OUTPUT_TOKENS = 16_384;
/** A model that was busy or ran out of time is skipped this long, so the next question does not wait for it again. */
const BUSY_MS = 5 * 60_000;
/**
 * A model out of its daily or monthly quota is skipped this long.
 * shortcut: it is tried once an hour rather than at the quota's reset (midnight Pacific for daily ones), read the reset time if Google starts sending it (shortcut 175).
 */
const QUOTA_MS = 60 * 60_000;
const BUSY = [429, 503];

/** How long to pass over a model that refused as busy: an hour for a day's or month's quota, else the wait it asks for, else 5 minutes. */
export function restMs(why: string): number {
  if (/per ?(day|month)|daily|monthly/i.test(why)) return QUOTA_MS;
  const seconds = Number(/"retryDelay":\s*"(\d+(?:\.\d+)?)s"/.exec(why)?.[1]);
  return seconds > 0 ? seconds * 1000 : BUSY_MS;
}

interface GeminiPart {
  candidates?: { content?: { parts?: { text?: string; thought?: boolean }[] }; finishReason?: string }[];
  usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number; thoughtsTokenCount?: number };
}

/** Gemini over REST, streaming. A busy, limited or failing model hands over to the next one. */
export class GeminiLlm extends Llm {
  private readonly log = new Logger(GeminiLlm.name);
  private readonly busyUntil = new Map<string, number>();
  /** Models that refused a thinking level (each generation names the setting differently): asked without one. */
  private readonly noThinkingLevel = new Set<string>();

  constructor(
    private readonly config: GeminiConfig,
    private readonly fetcher: typeof fetch = fetch,
  ) {
    super();
  }

  get configured() {
    return this.config.apiKey !== null;
  }

  async generate(request: LlmRequest): Promise<string> {
    const { models: all } = this.config;
    const byTier = [...all.filter((m) => m.tier === request.tier), ...all.filter((m) => m.tier !== request.tier)].map((m) => m.id);
    const order = [...new Set(request.model ? [request.model, ...byTier] : byTier)];
    const free = order.filter((m) => (this.busyUntil.get(m) ?? 0) <= Date.now());
    const deadline = Date.now() + DEADLINE_MS;
    let failure: Error = new Error("No model configured");
    const models = free.length ? free : order;
    for (const model of models) {
      if (Date.now() >= deadline) break;
      let streamed = false;
      try {
        const onChunk = (t: string) => {
          const shown = request.onChunk(t);
          if (shown) streamed = true;
          return shown;
        };
        return await this.request(model, { ...request, quick: request.quick && model !== models.at(-1), onChunk }, deadline);
      } catch (e) {
        failure = e as Error;
        if (!request.signal?.aborted) this.log.warn(`${model} gave no answer: ${String(failure.cause ?? failure.message)}`);
        // Stopped by the person, or part of an answer is already on screen: a second model would start over. Text the
        // person never saw, such as a plan, does not count: the next model takes over.
        if (request.signal?.aborted || streamed) break;
      }
    }
    throw failure;
  }

  private async request(model: string, request: LlmRequest, deadline: number): Promise<string> {
    const call: AssistantCall = { model, status: 0, promptTokens: 0, outputTokens: 0, thinkingTokens: 0, ms: 0 };
    request.calls.push(call);
    const started = Date.now();
    const total = AbortSignal.timeout(Math.max(1, Math.min(TIMEOUT_MS, deadline - started)));
    const slow = new AbortController();
    const first = request.quick ? setTimeout(() => slow.abort(), QUICK_MS) : undefined;
    const timeout = AbortSignal.any([total, slow.signal]);
    const level = this.noThinkingLevel.has(model) ? null : request.tier === "fast" ? "MINIMAL" : "LOW";
    try {
      const res = await this.fetcher(`${BASE}/${model}:streamGenerateContent?alt=sse`, {
        method: "POST",
        // The key goes in a header, never in the address, so it cannot end up in a log.
        headers: { "content-type": "application/json", "x-goog-api-key": this.config.apiKey ?? "" },
        signal: request.signal ? AbortSignal.any([timeout, request.signal]) : timeout,
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: request.system }] },
          contents: request.turns.map((t) => ({ role: t.role, parts: [{ text: t.text }] })),
          generationConfig: {
            maxOutputTokens: MAX_OUTPUT_TOKENS,
            responseMimeType: "application/json",
            responseSchema: request.schema,
            ...(level ? { thinkingConfig: { thinkingLevel: level } } : {}),
          },
        }),
      });
      call.status = res.status;
      if (!res.ok) {
        const body = await res.text();
        const why = body.slice(0, 300);
        if (res.status === 400 && level && /thinking/i.test(why)) {
          this.noThinkingLevel.add(model);
          return await this.request(model, request, deadline);
        }
        if (BUSY.includes(res.status)) {
          // The quota's name can sit past the first 300 characters, so the whole body is read.
          this.busyUntil.set(model, Date.now() + restMs(body));
          throw new AssistantError(`The language model ${model} is busy or over its limit. Please try again in a few minutes.`, { cause: `${res.status} ${why}` });
        }
        throw new Error(`Gemini ${res.status} for ${model}: ${why}`);
      }
      return await this.read(model, res, (t) => (clearTimeout(first), request.onChunk(t)), call);
    } catch (e) {
      if (!timeout.aborted || request.signal?.aborted) throw e;
      call.status = 408;
      this.busyUntil.set(model, Date.now() + BUSY_MS);
      const seconds = Math.round((Date.now() - started) / 1000);
      throw new AssistantError(`The language model ${model} did not finish within ${seconds} seconds. Choose another model under the question box, or ask something narrower.`, { cause: `timed out after ${seconds} s` });
    } finally {
      clearTimeout(first);
      call.ms = Date.now() - started;
    }
  }

  /** Reads the server-sent events of a reply. An event can be split across packets, so the last line waits for its rest. */
  private async read(model: string, res: Response, onChunk: (text: string) => void, call: AssistantCall): Promise<string> {
    if (!res.body) throw new Error(`Gemini ${model}: no reply to read`);
    let text = "";
    let finish = "unknown";
    let buffer = "";
    const handle = (line: string) => {
      if (!line.startsWith("data:")) return;
      const part = JSON.parse(line.slice(5)) as GeminiPart;
      const candidate = part.candidates?.[0];
      // `thought` parts are the model's reasoning, not the reply.
      const next = (candidate?.content?.parts ?? []).filter((p) => !p.thought).map((p) => p.text ?? "").join("");
      if (next) {
        text += next;
        onChunk(next);
      }
      finish = candidate?.finishReason ?? finish;
      if (part.usageMetadata) {
        call.promptTokens = part.usageMetadata.promptTokenCount ?? 0;
        call.outputTokens = part.usageMetadata.candidatesTokenCount ?? 0;
        call.thinkingTokens = part.usageMetadata.thoughtsTokenCount ?? 0;
      }
    };
    const decoder = new TextDecoder();
    for await (const bytes of res.body as unknown as AsyncIterable<Uint8Array>) {
      const lines = (buffer + decoder.decode(bytes, { stream: true })).split(/\r?\n/);
      buffer = lines.pop() ?? "";
      lines.forEach(handle);
    }
    if (buffer.trim()) handle(buffer);
    if (!text) throw new Error(`Gemini ${model}: empty reply (finish: ${finish})`);
    return text;
  }
}
