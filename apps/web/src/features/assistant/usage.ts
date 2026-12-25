import type { AssistantRecord } from "@pmis/shared";

/** What the questions took, in total and per model. */
export function usageOf(records: AssistantRecord[]) {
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
