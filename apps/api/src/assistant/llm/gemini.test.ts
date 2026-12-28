import type { AssistantCall } from "@pmis/shared";
import { expect, it, vi } from "vitest";
import { GeminiLlm, restMs } from "./gemini";

const event = (text: string, usage?: object) => `data: ${JSON.stringify({ candidates: [{ content: { parts: [{ text }] }, finishReason: "STOP" }], usageMetadata: usage })}\r\n\r\n`;

function gemini(...replies: ((body: { generationConfig: object }, signal: AbortSignal) => Response | Promise<Response>)[]) {
  const urls: string[] = [];
  const fetcher = (async (url: string, init: RequestInit) => {
    urls.push(url);
    return replies.shift()!(JSON.parse(String(init.body)), init.signal!);
  }) as unknown as typeof fetch;
  const llm = new GeminiLlm({ apiKey: "KEY", models: [{ id: "small", tier: "fast" }, { id: "large", tier: "strong" }] }, fetcher);
  const calls: AssistantCall[] = [];
  const said: string[] = [];
  return { urls, calls, said, ask: (tier: "fast" | "strong", quick?: boolean, model?: string, shown = true) => llm.generate({ tier, quick, model: model as never, system: "s", turns: [], schema: {}, onChunk: (t) => (said.push(t), shown), calls }) };
}

it("reads a streamed reply split anywhere, and counts its tokens", async () => {
  const bytes = new TextEncoder().encode(event("₹12 ") + event("Cr", { promptTokenCount: 10, candidatesTokenCount: 2, thoughtsTokenCount: 3 }));
  const g = gemini(() => new Response(new ReadableStream({ start(c) { for (const b of bytes) c.enqueue(new Uint8Array([b])); c.close(); } })));
  expect(await g.ask("fast")).toBe("₹12 Cr");
  expect(g.said).toEqual(["₹12 ", "Cr"]);
  expect(g.calls).toMatchObject([{ model: "small", status: 200, promptTokens: 10, outputTokens: 2, thinkingTokens: 3 }]);
  // The key is a header: an address ends up in logs.
  expect(g.urls[0]).not.toContain("KEY");
});

it("hands over to the other model when one is busy, and leaves the busy one alone for a while", async () => {
  const g = gemini(() => new Response("busy", { status: 503 }), () => new Response(event("a")), () => new Response(event("b")));
  expect(await g.ask("strong")).toBe("a");
  expect(await g.ask("strong")).toBe("b");
  expect(g.calls.map((c) => [c.model, c.status])).toEqual([["large", 503], ["small", 200], ["small", 200]]);
});

it("asks again without a thinking level when a model does not know it", async () => {
  const g = gemini(() => new Response("Thinking level is not supported", { status: 400 }), (b) => new Response(event("thinkingConfig" in b.generationConfig ? "with" : "without")));
  expect(await g.ask("fast")).toBe("without");
});

it("hands over when a model runs out of time, leaves it alone for a while, and says which one was slow", async () => {
  const now = vi.spyOn(AbortSignal, "timeout").mockImplementation(() => AbortSignal.abort(new DOMException("aborted due to timeout", "TimeoutError")));
  const late = () => { throw new DOMException("aborted due to timeout", "TimeoutError"); };
  try {
    const g = gemini(late, late);
    await expect(g.ask("fast")).rejects.toThrow(/large did not finish within \d+ seconds/);
    expect(g.calls.map((c) => [c.model, c.status])).toEqual([["small", 408], ["large", 408]]);
    const h = gemini(late, () => new Response(event("a")), () => new Response(event("b")));
    expect([await h.ask("fast"), await h.ask("fast")]).toEqual(["a", "b"]);
    expect(h.calls.map((c) => c.model)).toEqual(["small", "large", "large"]);
  } finally {
    now.mockRestore();
  }
});

it("does not wait long for the first words of a quick step", async () => {
  vi.useFakeTimers();
  try {
    const never = (_body: unknown, signal: AbortSignal) => new Promise<Response>((_ok, no) => signal.addEventListener("abort", () => no(signal.reason)));
    const g = gemini(never, () => new Response(event("a")));
    const said = g.ask("fast", true);
    await vi.advanceTimersByTimeAsync(15_000);
    expect(await said).toBe("a");
    expect(g.calls.map((c) => [c.model, c.status])).toEqual([["small", 408], ["large", 200]]);
  } finally {
    vi.useRealTimers();
  }
});

it("asks the chosen model first, and the next one when it is over its limit", async () => {
  const g = gemini(() => new Response("quota GenerateRequestsPerDayPerProjectPerModel exceeded", { status: 429 }), () => new Response(event("a")));
  expect(await g.ask("fast", false, "large")).toBe("a");
  expect(g.calls.map((c) => [c.model, c.status])).toEqual([["large", 429], ["small", 200]]);
});

it("passes over a model for an hour on a day's or month's quota, else for the wait it asks", () => {
  expect(restMs("GenerateRequestsPerDayPerProjectPerModel-FreeTier")).toBe(3_600_000);
  expect(restMs("monthly spending cap")).toBe(3_600_000);
  expect(restMs('{"retryDelay": "37s"}')).toBe(37_000);
  expect(restMs("overloaded")).toBe(300_000);
});

it("hands over after text the person never saw, but not once an answer is on screen", async () => {
  // The text arrives, then the connection drops on the next read.
  const dropped = () => {
    let sent = false;
    return new Response(new ReadableStream({ pull(c) { if (sent) return c.error(new Error("connection dropped")); sent = true; c.enqueue(new TextEncoder().encode(event("{\"action\":\"query\""))); } }));
  };
  const hidden = gemini(dropped, () => new Response(event("a")));
  expect(await hidden.ask("fast", false, undefined, false)).toBe("a");
  const seen = gemini(dropped, () => new Response(event("a")));
  await expect(seen.ask("fast")).rejects.toThrow("connection dropped");
  expect(seen.calls).toHaveLength(1);
});
