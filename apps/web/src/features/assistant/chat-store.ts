import { ASSISTANT_QUESTION_MAX, type AssistantConversation, type AssistantMessage, type AssistantModelId, type AssistantReply, type AssistantStage, type AssistantTable } from "@pmis/shared";
import { useSyncExternalStore } from "react";
import { api } from "@/lib/api";
import { askAssistant } from "./stream";

export interface QuestionAnswer {
  question: string;
  answer: string;
}
/**
 * `text` is what was sent. `answers` are the questions asked back that it answers, shown instead of it. A reply is
 * `hidden` when it was given with rights the person has lost since (ADR 0045).
 */
export type Message = { id: number; from: "user"; text: string; answers?: QuestionAnswer[] } | { id: number; from: "bot"; reply: AssistantReply; hidden?: boolean } | { id: number; from: "error"; text: string };

interface Chat {
  /** The conversation kept on the server; null until the first question of a new chat is answered. */
  conversationId: string | null;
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

const EMPTY: Chat = { conversationId: null, messages: [], busy: false, stage: null, streamed: "", draft: "", picks: {}, table: null };

/**
 * The open conversation, shared by the floating window and the page, so moving between them loses nothing. The server
 * keeps it (ADR 0045): it can be opened again from Recent chats after a reload or a sign-out.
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

export const setDraft = (draft: string) => set({ draft });
export const openTable = (table: AssistantTable) => set({ table });

/** Starts over: an answer still being written is stopped, and the next question starts a new conversation. */
export function newChat() {
  running?.abort();
  running = null;
  set(EMPTY);
}

const fromServer = (m: AssistantMessage): Message =>
  m.from === "user" ? { id: nextId++, from: "user", text: m.text, answers: m.answers ?? undefined } : m.from === "bot" ? { id: nextId++, from: "bot", reply: m.reply, hidden: m.hidden } : { id: nextId++, from: "error", text: m.text };

/** Opens one of the person's conversations to read it or carry on. Throws words fit to show when it cannot. */
export async function openConversation(id: string) {
  const { messages } = await api.get<{ conversation: AssistantConversation; messages: AssistantMessage[] }>(`/assistant/conversations/${id}`);
  newChat();
  set({ conversationId: id, messages: messages.map(fromServer) });
}

/** After a conversation is deleted: the chat on screen starts over if it was that one. */
export function forgetConversation(id: string) {
  if (chat.conversationId === id) newChat();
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
  set({ messages: [...chat.messages, { id: nextId++, from: "user", text: message, answers }], busy: true, stage: null, streamed: "", draft: "", picks: {} });
  // A conversation cleared meanwhile must not receive this answer.
  const current = () => running === stop;
  let last: Message;
  try {
    const reply = await askAssistant(
      { message, conversationId: chat.conversationId ?? undefined, answers, ...scope },
      { conversation: (id) => current() && set({ conversationId: id }), stage: (name, detail) => current() && set({ stage: { name, detail }, streamed: "" }), chunk: (t) => current() && set({ streamed: chat.streamed + t }) },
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
