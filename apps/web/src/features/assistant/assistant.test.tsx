import { type AssistantRecord, type AssistantReply, assistantUsage } from "@pmis/shared";
import { afterEach, describe, expect, it, vi } from "vitest";
import { makeMe, renderAt } from "@/test/render";
import { ChatPanel, stageWords } from "./ChatPanel";
import { ask, newChat, openConversation, pendingQuestions, pick } from "./chat-store";
import { formatCell, toCsv } from "./table";
import { askAssistant, takeEvents } from "./stream";

const reply = (over: Partial<AssistantReply> = {}): AssistantReply => ({ action: "answer", message: "**Fine**", questions: [], tables: [], photos: [], unverified: [], ...over });
const sse = (name: string, data: unknown) => `event: ${name}\ndata: ${JSON.stringify(data)}\n\n`;
/** Answers each request with these events, a few bytes at a time. */
function serve(...answers: string[]) {
  const sent: { message: string; conversationId?: string; projectId?: string }[] = [];
  vi.stubGlobal("fetch", vi.fn(async (_: string, init: RequestInit) => {
    sent.push(JSON.parse(String(init.body)));
    const bytes = new TextEncoder().encode(answers.shift());
    return new Response(new ReadableStream({ start(c) { for (let i = 0; i < bytes.length; i += 5) c.enqueue(bytes.slice(i, i + 5)); c.close(); } }));
  }));
  return sent;
}
const page = (data: Parameters<typeof renderAt>[0]["data"] = []) => renderAt({ ui: () => <ChatPanel onOpenTable={() => {}} />, path: "/", url: "/", me: makeMe(), data });
afterEach(() => {
  newChat();
  vi.unstubAllGlobals();
});

describe("the event stream", () => {
  it("is read across packets, skipping keep-alives", async () => {
    expect(takeEvents(`: waiting\n\n${sse("chunk", { text: "a\n\nb" })}event: do`)).toEqual({ events: [{ name: "chunk", data: '{"text":"a\\n\\nb"}' }], rest: "event: do" });
    serve(sse("stage", { name: "querying", detail: "bills" }) + sse("chunk", { text: "₹1" }) + sse("done", reply()));
    const seen: string[] = [];
    expect(await askAssistant({ message: "q" }, { stage: (n, d) => seen.push(n, d), chunk: (t) => seen.push(t) }, new AbortController().signal)).toEqual(reply());
    expect(seen).toEqual(["querying", "bills", "₹1"]);
  });
  it("cut off half way is an error, not half an answer", async () => {
    serve(sse("chunk", { text: "The answer is" }));
    await expect(askAssistant({ message: "q" }, { stage: () => {}, chunk: () => {} }, new AbortController().signal)).rejects.toThrow("connection was lost");
  });
});

describe("the conversation", () => {
  it("offers questions, then shows the answer with its table and warnings, without links or pictures", async () => {
    expect(await page()).toContain("What is waiting for my approval?");
    serve(sse("done", reply({ message: "See ![x](https://evil.test/a.png) [here](https://evil.test) **now**", unverified: ["99 Cr"], tables: [{ title: "Bills", columns: ["Due", "Amount"], rows: [["2026-12-15", 1234567]], canExport: false }] })));
    await ask("Show bills");
    const html = await page();
    for (const text of ["Show bills", "<strong", "99 Cr", "15 Dec 2026", "12,34,567", "Open full table"]) expect(html).toContain(text);
    expect(html).not.toContain("evil.test");
    expect(html).not.toContain("Download CSV");
  });
  it("lets the person choose the model once there is one, and sends the choice", async () => {
    const picker = 'aria-label="Language model"';
    expect(await page([[["assistant", "models"], { models: [{ id: "gemini-3.6-flash", label: "Gemini 3.6 Flash", tier: "strong" }] }]])).toContain(picker);
    expect(await page([[["assistant", "models"], { models: null }]])).not.toContain(picker);
    const sent = serve(sse("done", reply()));
    await ask("q", { model: "gemini-3.6-flash" });
    expect(sent[0]).toMatchObject({ model: "gemini-3.6-flash" });
  });
  it("sends the answers to questions asked back once all are picked, in the same conversation", async () => {
    const sent = serve(sse("conversation", { id: "c1" }) + sse("done", reply({ action: "clarify", message: "Which?", questions: [{ question: "Project?", options: ["A", "B"] }, { question: "Basis?", options: ["Billed"] }] })), sse("done", reply()));
    await ask("Compare", { projectId: "p1" });
    pick("Project?", "A", { projectId: "p1" });
    expect(sent).toHaveLength(1);
    pick("Basis?", "Billed", { projectId: "p1" });
    await vi.waitFor(() => expect(sent).toHaveLength(2));
    // The server reads the turns before from the conversation; only its id goes along.
    expect(sent[1]).toEqual({ message: "Compare\nProject? A\nBasis? Billed", projectId: "p1", conversationId: "c1", answers: [{ question: "Project?", answer: "A" }, { question: "Basis?", answer: "Billed" }] });
  });
  it("keeps a question asked back and its answer in the conversation, picked or typed", async () => {
    const which = reply({ action: "clarify", message: "", questions: [{ question: "Which project?", options: ["Lakeside", "Bypass"] }] });
    for (const answer of [() => pick("Which project?", "Lakeside"), () => void ask("lakeside")]) {
      newChat();
      serve(sse("done", which));
      await ask("Show snags");
      const waiting = await page();
      expect(waiting).toContain("Which project?");
      expect(waiting).toContain(">Lakeside</button>");
      expect(waiting).not.toContain("could not work out");
      // Rendering replaces fetch, so the next answer is served after it.
      const sent = serve(sse("done", reply()));
      answer();
      await vi.waitFor(() => expect(sent).toHaveLength(1));
      expect(sent[0]!.message).toBe("Show snags\nWhich project? Lakeside");
      await vi.waitFor(async () => expect(await page()).toContain("<strong class=\"font-semibold\">Lakeside</strong>"));
      expect(await page()).toContain("Choices: Lakeside, Bypass");
    }
  });
  it("shows the photos of the project's own media", async () => {
    serve(sse("done", reply({ photos: [{ projectId: "p1", id: "m1", caption: "Slab, 24 Dec" }] })));
    await ask("Show photos");
    expect(await page()).toContain('src="/api/v1/projects/p1/media/m1?variant=thumb"');
  });
  it("starts over with a new chat, sending nothing of the one before", async () => {
    serve(sse("conversation", { id: "c1" }) + sse("done", reply()));
    await ask("First");
    newChat();
    expect(await page()).toContain("What would you like to know?");
    const sent = serve(sse("done", reply()));
    await ask("Second");
    expect(sent[0]).toEqual({ message: "Second" });
  });
  it("waits for no answer after a failure", () => {
    const messages = [{ id: 1, from: "user" as const, text: "q" }, { id: 2, from: "error" as const, text: "failed" }];
    expect(pendingQuestions({ messages, busy: false })).toEqual([]);
  });
  it("opens a kept conversation again, an answer given with rights lost since hidden, and carries it on", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ conversation: { id: "c9" }, messages: [
      { id: "1:q", from: "user", text: "Show bills", answers: null }, { id: "1", from: "bot", reply: reply({ message: "Two bills" }), hidden: false },
      { id: "2:q", from: "user", text: "And the amounts?", answers: null }, { id: "2", from: "bot", reply: reply({ message: "" }), hidden: true },
    ] }))));
    await openConversation("c9");
    const html = await page();
    for (const text of ["Show bills", "Two bills", "And the amounts?", "Answer hidden: your access has changed"]) expect(html).toContain(text);
    const sent = serve(sse("done", reply()));
    await ask("Next");
    expect(sent[0]).toMatchObject({ message: "Next", conversationId: "c9" });
  });
  it("says what it is reading", () => expect(stageWords({ name: "querying", detail: "schedule, period_review" })).toBe("Reading schedule, period review"));
});

it("writes a CSV that no spreadsheet runs as a formula", () => {
  expect(toCsv({ title: "T", columns: ["a", "b"], rows: [["=HYPERLINK(1)", -5], ['say "hi", ok', null]], canExport: true })).toBe("a,b\r\n'=HYPERLINK(1),-5\r\n\"say \"\"hi\"\", ok\",");
  expect([formatCell(null), formatCell(1234.567)]).toEqual(["-", "1,234.57"]);
});

it("adds up what the questions took", () => {
  const call = { model: "m", status: 200, promptTokens: 10, outputTokens: 2, thinkingTokens: 1, ms: 5 };
  const record = (over: Partial<AssistantRecord>) => ({ action: "answer", calls: [], tokens: 0, ms: 1000, ...over }) as AssistantRecord;
  expect(assistantUsage([record({}), record({ calls: [call, { ...call, status: 503 }], tokens: 26, ms: 3000 }), record({ action: "error" })])).toMatchObject({ questions: 3, failed: 1, free: 1, tokens: 26, models: [{ requests: 2, failed: 1, read: 20, written: 6 }] });
});
