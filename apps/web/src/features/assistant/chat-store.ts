import { ASSISTANT_HISTORY_MAX, ASSISTANT_QUESTION_MAX, type AssistantModelId, type AssistantReply, type AssistantStage, type AssistantTable, type AssistantTurn, assistantReplyText } from "@pmis/shared";
import { useSyncExternalStore } from "react";
import { askAssistant } from "./stream";

export interface QuestionAnswer {
  question: string;
  answer: string;
}
/** `text` is what was sent. `answers` are the questions asked back that it answers, shown instead of it. */
export type Message = { id: number; from: "user"; text: string; answers?: QuestionAnswer[] } | { id: number; from: "bot"; reply: AssistantReply } | { id: number; from: "error"; text: string };

interface Chat {
  messages: Message[];
  busy: boolean;
  stage: { name: AssistantStage; detail: string } | null;
  /** The answer so far, while it is written. */
  streamed: string;
  draft: string;
  /** Options chosen for the questions asked back, by question. */
  picks: Record<string, string>;
  /** The table opened at full size. */
  table: AssistantTable | null;
}

const EMPTY: Chat = { messages: [], busy: false, stage: null, streamed: "", draft: "", picks: {}, table: null };

/**
 * One conversation, shared by the floating window and the page, so moving between them loses nothing. It lives in
 * memory only: signing out reloads the app and clears it.
 */
let chat = EMPTY;
let nextId = 1;
let running: AbortController | null = null;
const listeners = new Set<() => void>();

function set(change: Partial<Chat>) {
  chat = { ...chat, ...change };
  for (const l of listeners) l();
}
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => void listeners.delete(l);
};
const get = () => chat;
export const useChat = () => useSyncExternalStore(subscribe, get, get);

/** The questions the assistant is waiting to have answered. */
export function pendingQuestions(c: Pick<Chat, "messages" | "busy">) {
  const last = c.messages.at(-1);
  return !c.busy && last?.from === "bot" && last.reply.action === "clarify" ? last.reply.questions : [];
}

const TURN_CHARS = 1500;
/** The last turns, short enough to send along: what "it" and "those" refer to. */
export function historyOf(messages: Message[]): AssistantTurn[] {
  return messages
    .filter((m) => m.from !== "error")
    .map((m): AssistantTurn => {
      if (m.from === "user") return { role: "user", text: m.text.slice(0, TURN_CHARS) };
      return { role: "model", text: assistantReplyText(m.reply).slice(0, TURN_CHARS) };
    })
    .slice(-ASSISTANT_HISTORY_MAX);
}

export const setDraft = (draft: string) => set({ draft });
export const openTable = (table: AssistantTable) => set({ table });

/** Starts over: an answer still being written is stopped, and nothing said before is sent along any more. */
export function newChat() {
  running?.abort();
  running = null;
  set(EMPTY);
}

export function stopAsking() {
  running?.abort();
}

/** What a question is asked about and with: the project on screen and the model chosen; neither when not given. */
export interface AskScope {
  projectId?: string;
  model?: AssistantModelId;
}

export async function ask(text: string, scope: AskScope = {}, answers?: QuestionAnswer[]) {
  const message = text.trim();
  if (!message || chat.busy) return;
  // An answer typed out counts as chosen.
  const [waiting, ...more] = answers ? [] : pendingQuestions(chat);
  const option = waiting && !more.length && waiting.options.find((o) => o.toLowerCase() === message.toLowerCase());
  if (option) return pick(waiting.question, option, scope);
  const stop = new AbortController();
  running = stop;
  const history = historyOf(chat.messages);
  set({ messages: [...chat.messages, { id: nextId++, from: "user", text: message, answers }], busy: true, stage: null, streamed: "", draft: "", picks: {} });
  // A conversation cleared meanwhile must not receive this answer.
  const current = () => running === stop;
  let last: Message;
  try {
    const reply = await askAssistant(
      { message, history, ...scope },
      { stage: (name, detail) => current() && set({ stage: { name, detail }, streamed: "" }), chunk: (t) => current() && set({ streamed: chat.streamed + t }) },
      stop.signal,
    );
    last = { id: nextId++, from: "bot", reply };
  } catch (e) {
    last = { id: nextId++, from: "error", text: stop.signal.aborted ? "Stopped." : e instanceof Error ? e.message : "Something went wrong. Please try again." };
  }
  if (current()) {
    running = null;
    set({ messages: [...chat.messages, last], busy: false, stage: null, streamed: "" });
  }
}

/** Chooses an answer to a question asked back; the last one missing sends them all. */
export function pick(question: string, option: string, scope: AskScope = {}) {
  const picks = { ...chat.picks, [question]: option };
  const pending = pendingQuestions(chat);
  if (!pending.every((q) => picks[q.question])) return set({ picks });
  const answers = pending.map((q) => ({ question: q.question, answer: picks[q.question]! }));
  const lines = answers.map((a) => `${a.question} ${a.answer}`).join("\n");
  // The question they belong to goes along, so it is understood, and can be read later, on its own.
  const asked = chat.messages.filter((m) => m.from === "user").at(-1)?.text ?? "";
  void ask(`${asked.slice(0, Math.max(0, ASSISTANT_QUESTION_MAX - lines.length - 1))}\n${lines}`, scope, answers);
}
