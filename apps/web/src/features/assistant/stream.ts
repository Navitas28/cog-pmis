import type { AssistantInput, AssistantReply, AssistantStage } from "@pmis/shared";
import { apiError } from "@/lib/api";

export interface AskEvents {
  /** The conversation the question is kept in (ADR 0045); told first. */
  conversation?: (id: string) => void;
  stage: (name: AssistantStage, detail: string) => void;
  chunk: (text: string) => void;
}

/** Splits server-sent events out of the text so far: the whole ones, and the rest that waits for more. */
export function takeEvents(buffer: string): { events: { name: string; data: string }[]; rest: string } {
  const parts = buffer.split("\n\n");
  const rest = parts.pop() ?? "";
  const events = parts.flatMap((p) => {
    const m = /^event: (\w+)\ndata: (.*)$/.exec(p);
    return m ? [{ name: m[1]!, data: m[2]! }] : []; // ": waiting" lines only keep the connection open
  });
  return { events, rest };
}

/** Asks the assistant and reports its progress. Resolves with the reply; throws words fit to show. */
export async function askAssistant(input: AssistantInput, on: AskEvents, signal: AbortSignal): Promise<AssistantReply> {
  const res = await fetch("/api/v1/assistant/ask", {
    method: "POST",
    credentials: "same-origin",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(input),
    signal,
  });
  if (!res.ok || !res.body) throw apiError(res, await res.json().catch(() => null));
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    const { events, rest } = takeEvents(buffer + decoder.decode(value, { stream: true }));
    buffer = rest;
    for (const e of events) {
      const data = JSON.parse(e.data);
      if (e.name === "conversation") on.conversation?.(data.id);
      else if (e.name === "stage") on.stage(data.name, data.detail ?? "");
      else if (e.name === "chunk") on.chunk(data.text);
      else if (e.name === "done") return data as AssistantReply;
      else if (e.name === "error") throw new Error(data.message);
    }
  }
  throw new Error("The connection was lost before the answer was complete. Please try again.");
}
