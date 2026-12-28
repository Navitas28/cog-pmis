import { ASSISTANT_MODEL_IDS, type AssistantModelId, type AssistantModels, type AssistantPhoto, type AssistantReply, type AssistantTable } from "@pmis/shared";
import { useQuery } from "@tanstack/react-query";
import { AlertTriangle, ArrowUp, Download, Expand, MessageSquarePlus, Mic, Square } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import Markdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import iconUrl from "@/assets/cognecto-app-icon.png";
import { Dropdown } from "@/components/dropdown";
import { Button } from "@/components/ui";
import { api } from "@/lib/api";
import { cn } from "@/lib/cn";
import { formatCount } from "@/lib/format";
import { inSentence, useLabels } from "@/lib/labels";
import { mediaUrl } from "@/lib/uploads";
import { ask, newChat, openTable, pendingQuestions, pick, setDraft, stopAsking, useChat } from "./chat-store";
import { downloadCsv, formatCell } from "./table";

const PREVIEW_ROWS = 6;

/** Questions to start with; most are answered from the records at once, without the language model. */
function useStarters(onProject: boolean): string[] {
  const L = useLabels();
  const many = (key: string) => L(key, "many").toLowerCase();
  return onProject
    ? [`How is this ${L("project").toLowerCase()} doing?`, `Why are we behind the ${inSentence(L("baseline"))}?`, `Which ${many("activity")} are late?`, "What work is measured but not billed yet?", `Which ${many("location")} are behind?`, `Show open ${many("snag")}`]
    : [`How are my ${many("project")} doing?`, `Which ${many("project")} are behind?`, `Which ${many("task")} are overdue?`, `What is waiting for my ${inSentence(L("approval"))}?`, "Where is cost running over budget?", "What does critical path mean?"];
}

const components: Components = {
  p: ({ children }) => <p className="my-2 leading-relaxed first:mt-0 last:mb-0">{children}</p>,
  ul: ({ children }) => <ul className="my-2 list-disc space-y-1 pl-5 marker:text-slate-400">{children}</ul>,
  ol: ({ children }) => <ol className="my-2 list-decimal space-y-1 pl-5 marker:text-brand-600">{children}</ol>,
  strong: ({ children }) => <strong className="font-semibold text-ink">{children}</strong>,
  table: ({ children }) => (
    <div className="my-3 overflow-x-auto rounded-lg border border-line">
      <table className="w-full text-left text-[0.8125rem] [&_td]:border-t [&_td]:border-line [&_td]:px-3 [&_td]:py-1.5 [&_th]:bg-slate-50 [&_th]:px-3 [&_th]:py-1.5 [&_th]:text-muted">{children}</table>
    </div>
  ),
};

/** The answer's Markdown. Links and pictures are left out: text in the records could otherwise make the browser call another site. */
const AnswerText = ({ text }: { text: string }) => (
  <Markdown remarkPlugins={[remarkGfm]} components={components} disallowedElements={["a", "img"]} unwrapDisallowed>
    {text}
  </Markdown>
);

function TablePreview({ table, onOpen }: { table: AssistantTable; onOpen: (t: AssistantTable) => void }) {
  return (
    <div className="mt-3 overflow-hidden rounded-xl border border-line">
      <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-line bg-slate-50 px-3 py-2">
        <p className="text-[0.8125rem] font-semibold text-ink">{table.title}</p>
        <p className="text-xs text-muted">
          {formatCount(table.rows.length)} {table.rows.length === 1 ? "row" : "rows"}
          {table.rows.length > PREVIEW_ROWS && `, first ${PREVIEW_ROWS} shown`}
        </p>
      </div>
      <div className="overflow-x-auto">
        <table className="tabular w-full whitespace-nowrap text-left text-[0.8125rem]">
          <thead className="text-muted">
            <tr>{table.columns.map((c) => <th key={c} className="px-3 py-1.5 font-medium">{c}</th>)}</tr>
          </thead>
          <tbody>
            {table.rows.slice(0, PREVIEW_ROWS).map((r, i) => (
              <tr key={i} className="border-t border-line">
                {r.map((v, j) => <td key={j} className={cn("max-w-72 truncate px-3 py-1.5", typeof v === "number" && "text-right")}>{formatCell(v)}</td>)}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="flex gap-2 border-t border-line px-3 py-2">
        <Button size="sm" onClick={() => onOpen(table)}><Expand className="size-3.5" /> Open full table</Button>
        {table.canExport && <Button size="sm" variant="ghost" onClick={() => downloadCsv(table)}><Download className="size-3.5" /> Download CSV</Button>}
      </div>
    </div>
  );
}

/** The Cognecto mark with a small "AI" tag at its lower right: the assistant's face wherever it appears. */
export const AssistantIcon = ({ className }: { className?: string }) => (
  <span className={cn("relative inline-block shrink-0", className)}>
    <img src={iconUrl} alt="" className="size-full rounded-[24%]" />
    <span className="absolute -bottom-1 -right-1.5 rounded-[0.3rem] bg-white px-1 text-[0.5625rem] font-bold leading-[1.15rem] text-[#1F60C0] shadow-sm ring-1 ring-[#1F60C0]/20">AI</span>
  </span>
);

const Avatar = () => <AssistantIcon className="mt-0.5 size-8" />;

/** Photos of the project's own media, each opening in a new tab. The browser fetches them with the person's rights. */
const Photos = ({ photos }: { photos: AssistantPhoto[] }) => (
  <div className="mt-3 flex flex-wrap gap-2">
    {photos.map((p) => (
      <a key={p.id} href={mediaUrl(p.projectId, p.id)} target="_blank" rel="noreferrer" title={p.caption} className="block size-24 overflow-hidden rounded-lg border border-line bg-slate-50">
        <img src={mediaUrl(p.projectId, p.id, "thumb")} alt={p.caption} className="size-full object-cover" loading="lazy" />
      </a>
    ))}
  </div>
);

/** What was asked back. It stays in the conversation; only while it waits can an option be chosen. */
function Asked({ questions, picks, onPick }: { questions: AssistantReply["questions"]; picks: Record<string, string>; onPick?: (question: string, option: string) => void }) {
  return questions.map((q) => (
    <fieldset key={q.question} className="mt-3 first:mt-0">
      <legend className="mb-2 font-medium text-ink">{q.question}</legend>
      {onPick ? (
        <div className="flex flex-wrap gap-2">
          {q.options.map((o) => (
            <button key={o} type="button" aria-pressed={picks[q.question] === o} onClick={() => onPick(q.question, o)} className={cn("rounded-full border px-3 py-1 text-[0.8125rem]", picks[q.question] === o ? "border-brand-600 bg-brand-50 text-brand-700" : "border-line hover:border-brand-200 hover:bg-brand-50")}>
              {o}
            </button>
          ))}
        </div>
      ) : (
        q.options.length > 0 && <p className="text-[0.8125rem] text-muted">{`Choices: ${q.options.join(", ")}`}</p>
      )}
    </fieldset>
  ));
}

function Answer({ reply, onOpenTable }: { reply: AssistantReply; onOpenTable: (t: AssistantTable) => void }) {
  return (
    <>
      {reply.message && <AnswerText text={reply.message} />}
      {reply.unverified.length > 0 && (
        <p className="mt-3 flex items-start gap-2 rounded-lg bg-amber-50 px-3 py-2 text-[0.8125rem] text-warn">
          <AlertTriangle className="mt-0.5 size-4 shrink-0" />
          Check these figures, they were not found in the records read: {reply.unverified.join(", ")}
        </p>
      )}
      {reply.photos.length > 0 && <Photos photos={reply.photos} />}
      {reply.tables.map((t, i) => <TablePreview key={i} table={t} onOpen={onOpenTable} />)}
    </>
  );
}

/** What the server says it is doing, in words. */
export function stageWords(stage: ReturnType<typeof useChat>["stage"]): string {
  if (stage?.name === "querying") return `Reading ${stage.detail.replace(/_/g, " ") || "the records"}`;
  return stage?.name === "explaining" ? "Writing the answer" : "Understanding the question";
}

const AUTO = "auto";
const MODEL_KEY = "pmis.assistant.model";

/** The model this browser chose for its questions; undefined lets each step use its own. */
function useModelChoice() {
  // A model since taken off the list falls back to Auto.
  const [model, setModel] = useState(() => ASSISTANT_MODEL_IDS.find((t) => t === localStorage.getItem(MODEL_KEY)));
  const choose = (v: AssistantModelId | typeof AUTO) => {
    localStorage.setItem(MODEL_KEY, v);
    setModel(v === AUTO ? undefined : v);
  };
  return [model, choose] as const;
}

function ModelPicker({ model, onChoose }: { model?: AssistantModelId; onChoose: (v: AssistantModelId | typeof AUTO) => void }) {
  const { data } = useQuery({ queryKey: ["assistant", "models"], queryFn: () => api.get<{ models: AssistantModels }>("/assistant/models") });
  // An API older than the web app sends another shape: no picker then, rather than a broken screen.
  if (!Array.isArray(data?.models)) return null;
  return (
    <Dropdown
      ariaLabel="Language model"
      className="h-8 w-44 shrink-0 text-[0.8125rem]"
      value={model ?? AUTO}
      onChange={onChoose}
      options={[
        { value: AUTO, label: "Auto", hint: "Picks per step, switches when one is over its limit" },
        ...data.models.map((m) => ({ value: m.id, label: m.label, hint: m.tier === "fast" ? "Quick" : undefined })),
      ]}
    />
  );
}

/** The browser's own speech recognition (Chrome, Edge, Safari); absent elsewhere, so the microphone is not offered. */
interface Recognition {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  onresult: ((e: { results: SpeechRecognitionResultList }) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
}
const SpeechRecognition = (globalThis as { SpeechRecognition?: new () => Recognition; webkitSpeechRecognition?: new () => Recognition }).SpeechRecognition ?? (globalThis as { webkitSpeechRecognition?: new () => Recognition }).webkitSpeechRecognition;

/** Speaking into the question box: the words heard so far are added after what was typed, and corrected as the browser hears more. */
function useDictation(draft: string) {
  const [listening, setListening] = useState(false);
  const running = useRef<Recognition | null>(null);
  useEffect(() => () => running.current?.abort(), []);
  const stop = () => running.current?.stop();
  const toggle = () => {
    if (running.current) return stop();
    const r = new SpeechRecognition!();
    r.lang = navigator.language;
    r.interimResults = true;
    r.continuous = true;
    const typed = draft.trimEnd();
    r.onresult = (e) => {
      const heard = Array.from(e.results, (x) => x[0]?.transcript ?? "").join("").trim();
      setDraft([typed, heard].filter(Boolean).join(" "));
    };
    // Also called after an error, such as a refused microphone.
    r.onend = () => {
      running.current = null;
      setListening(false);
    };
    running.current = r;
    r.start();
    setListening(true);
  };
  return { supported: !!SpeechRecognition, listening, toggle, stop };
}

/** The conversation and the box to type in, for the floating window (compact: fewer suggestions) and the page. */
export function ChatPanel({ projectId, onOpenTable, compact }: { projectId?: string; onOpenTable: () => void; compact?: boolean }) {
  const { messages, busy, stage, streamed, draft, picks, ...rest } = useChat();
  const [model, chooseModel] = useModelChoice();
  const dictation = useDictation(draft);
  const scope = { projectId, model };
  const starters = useStarters(!!projectId).slice(0, compact ? 4 : undefined);
  const L = useLabels();
  const topics = [inSentence(L("progress")), "delays", inSentence(L("running_bill", "many")), inSentence(L("cash_flow")), inSentence(L("approval", "many"))];
  const scroller = useRef<HTMLDivElement>(null);
  const pending = pendingQuestions({ messages, busy, ...rest });
  const show = (t: AssistantTable) => {
    openTable(t);
    onOpenTable();
  };

  useEffect(() => {
    const el = scroller.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages, busy, streamed]);

  const send = () => {
    dictation.stop();
    void ask(draft, scope);
  };
  return (
    <div className="flex h-full min-h-0 flex-col">
      <div ref={scroller} className="min-h-0 flex-1 overflow-y-auto px-4 py-5">
        <div className="mx-auto max-w-3xl space-y-5">
          {messages.length === 0 && (
            <div className="py-4 text-center">
              <AssistantIcon className="size-12" />
              <h2 className="mt-4 text-lg font-semibold text-ink">What would you like to know?</h2>
              <p className="mx-auto mt-1 max-w-md text-sm text-muted">Ask about {topics.slice(0, -1).join(", ")} or {topics.at(-1)}. I read the records you can see and never change them. Only you can open your chats; they are kept for 90 days.</p>
              <div className="mt-5 grid gap-2 text-left sm:grid-cols-2">
                {starters.map((q) => (
                  <button key={q} type="button" onClick={() => void ask(q, scope)} className="rounded-xl border border-line bg-white px-4 py-3 text-left text-sm text-ink hover:border-brand-200 hover:bg-brand-50">
                    {q}
                  </button>
                ))}
              </div>
            </div>
          )}
          {messages.map((m) =>
            m.from === "user" ? (
              <div key={m.id} className="flex justify-end">
                <div className="max-w-[85%] whitespace-pre-wrap break-words rounded-2xl rounded-br-md bg-brand-600 px-4 py-2.5 text-white">
                  {m.answers ? m.answers.map((a) => <p key={a.question}><span className="text-brand-100">{a.question}</span> <strong className="font-semibold">{a.answer}</strong></p>) : m.text}
                </div>
              </div>
            ) : (
              <div key={m.id} className="flex gap-3">
                <Avatar />
                <div className={cn("min-w-0 flex-1 break-words rounded-2xl rounded-tl-md border px-4 py-3", m.from === "error" ? "border-red-200 bg-red-50 text-red-800" : "border-line bg-white")}>
                  {m.from === "error" ? m.text : m.hidden ? <p className="italic text-muted">Answer hidden: your access has changed since this was asked.</p> : <Answer reply={m.reply} onOpenTable={show} />}
                  {m.from === "bot" && <Asked questions={m.reply.questions} picks={picks} onPick={pending === m.reply.questions ? (q, o) => pick(q, o, scope) : undefined} />}
                </div>
              </div>
            ),
          )}
          {busy && (
            <div className="flex gap-3">
              <Avatar />
              <div className="min-w-0 flex-1 rounded-2xl rounded-tl-md border border-line bg-white px-4 py-3">
                {streamed ? <AnswerText text={streamed} /> : <p role="status" className="animate-pulse text-muted">{stageWords(stage)}...</p>}
              </div>
            </div>
          )}
        </div>
      </div>

      <form
        className="border-t border-line bg-white px-4 py-3"
        onSubmit={(e) => {
          e.preventDefault();
          send();
        }}
      >
        <div className="mx-auto max-w-3xl">
          <div className="flex items-end gap-2 rounded-xl border border-line bg-white p-1.5 focus-within:border-brand-500 focus-within:ring-3 focus-within:ring-brand-100">
            <textarea
              aria-label="Your question"
              rows={1}
              maxLength={2000}
              value={draft}
              placeholder={pending.length ? "Pick an answer above, or type your own" : "Ask a question"}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => {
                // Enter that confirms a word of an input method (Hindi, Kannada) must not send.
                if (e.key !== "Enter" || e.shiftKey || e.nativeEvent.isComposing) return;
                e.preventDefault();
                send();
              }}
              className="field-sizing-content max-h-40 min-h-9 flex-1 resize-none bg-transparent px-2.5 py-1.5 leading-normal focus:outline-none"
            />
            {dictation.supported && (
              <Button type="button" size="sm" variant="ghost" className={cn("size-9 px-0", dictation.listening && "animate-pulse bg-red-50 text-red-600 hover:bg-red-100 hover:text-red-700")} aria-label={dictation.listening ? "Stop listening" : "Speak your question"} title={dictation.listening ? "Stop listening" : "Speak your question"} aria-pressed={dictation.listening} onClick={dictation.toggle}>
                <Mic className="size-4" />
              </Button>
            )}
            {busy ? (
              <Button type="button" size="sm" className="size-9 px-0" aria-label="Stop" onClick={stopAsking}><Square className="size-3.5 fill-current" /></Button>
            ) : (
              <Button type="submit" variant="primary" size="sm" className="size-9 px-0" aria-label="Send" disabled={!draft.trim()}><ArrowUp className="size-4" /></Button>
            )}
          </div>
          <div className="mt-2 flex items-center gap-2">
            <ModelPicker model={model} onChoose={chooseModel} />
            <Button type="button" size="sm" variant="ghost" className="ml-auto shrink-0" onClick={newChat} disabled={!messages.length && !busy}><MessageSquarePlus className="size-4" /> New chat</Button>
          </div>
          <p className="mt-2 text-center text-[0.6875rem] text-muted">Answers can be wrong. Check a figure on its screen before you act on it.</p>
        </div>
      </form>
    </div>
  );
}
