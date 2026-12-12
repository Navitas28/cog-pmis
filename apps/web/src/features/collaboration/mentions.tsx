import { AtSign } from "lucide-react";
import { type KeyboardEvent, type ReactNode, useLayoutEffect, useRef, useState } from "react";
import { textareaClass } from "@/features/approvals/approval-ui";
import { cn } from "@/lib/cn";
import { useRoleLabel } from "@/lib/labels";
import type { Person } from "./types";

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** A comment body with each mentioned person's "@Name" shown as a chip. */
export function MentionText({ body, mentions }: { body: string; mentions: { id: string; name: string }[] }) {
  if (!mentions.length) return <>{body}</>;
  const names = [...new Set(mentions.map((m) => m.name))].sort((a, b) => b.length - a.length);
  const parts = body.split(new RegExp(`(@(?:${names.map(escape).join("|")}))`, "g"));
  const out: ReactNode[] = parts.map((p, i) =>
    i % 2 === 1 ? (
      <span key={i} className="mx-px inline-flex items-center rounded-full bg-brand-50 px-1.5 text-[0.875rem] font-medium text-brand-700" data-mention>
        {p}
      </span>
    ) : (
      p
    ),
  );
  return <>{out}</>;
}

/** The "@word" being typed just before the caret, or null. */
function mentionQuery(text: string, caret: number): { start: number; query: string } | null {
  const m = /(^|\s)@([^\s@]{0,30})$/.exec(text.slice(0, caret));
  return m ? { start: caret - m[2]!.length - 1, query: m[2]! } : null;
}

/** Of the people picked while writing, those still named in the body: whom the comment notifies. */
export const mentionedIds = (body: string, picked: Person[]) => [...new Set(picked.filter((p) => body.includes(`@${p.name}`)).map((p) => p.id))];

/**
 * A comment box: typing "@" (or the @ button) opens a pick-list of the people who can open the record, and choosing
 * one writes "@Name" into the text. Enter with Ctrl or Cmd sends.
 */
export function MentionInput({
  value,
  onChange,
  people,
  onPick,
  onSubmit,
  placeholder,
  ariaLabel,
  busy = false,
}: {
  value: string;
  onChange: (v: string) => void;
  people: Person[];
  onPick: (p: Person) => void;
  onSubmit: () => void;
  placeholder: string;
  ariaLabel: string;
  /** While the comment is being sent: the text stays as it is until it is cleared. */
  busy?: boolean;
}) {
  const roleLabel = useRoleLabel();
  const ref = useRef<HTMLTextAreaElement>(null);
  const [query, setQuery] = useState<{ start: number; query: string } | null>(null);
  const [active, setActive] = useState(0);
  /** Where the caret goes once a text change made here has rendered. */
  const caretAfter = useRef<number | null>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (el && caretAfter.current !== null) {
      el.focus();
      el.setSelectionRange(caretAfter.current, caretAfter.current);
      caretAfter.current = null;
    }
  }, [value]);
  const matches = query
    ? people
        .filter(
          (p) =>
            p.name
              .toLowerCase()
              .split(/\s+/)
              .some((w) => w.startsWith(query.query.toLowerCase())) || p.name.toLowerCase().startsWith(query.query.toLowerCase()),
        )
        .slice(0, 8)
    : [];
  const open = !!query && matches.length > 0;

  const sync = (text: string, caret: number) => {
    const q = mentionQuery(text, caret);
    setQuery(q);
    if (q?.query !== query?.query) setActive(0);
  };

  const pick = (p: Person) => {
    const el = ref.current;
    if (!query || !el) return;
    const caret = el.selectionStart;
    const insert = `@${p.name} `;
    const next = value.slice(0, query.start) + insert + value.slice(caret);
    onChange(next);
    onPick(p);
    setQuery(null);
    caretAfter.current = query.start + insert.length;
  };

  const startMention = () => {
    const el = ref.current;
    if (!el) return;
    const caret = el.selectionStart ?? value.length;
    const before = value.slice(0, caret);
    const insert = before === "" || /\s$/.test(before) ? "@" : " @";
    const next = before + insert + value.slice(caret);
    onChange(next);
    const at = caret + insert.length;
    caretAfter.current = at;
    sync(next, at);
  };

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (open) {
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        setActive((a) => (a + (e.key === "ArrowDown" ? 1 : matches.length - 1)) % matches.length);
        return;
      }
      if (e.key === "Enter" || e.key === "Tab") {
        e.preventDefault();
        pick(matches[active] ?? matches[0]!);
        return;
      }
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        setQuery(null);
        return;
      }
    }
    if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
      e.preventDefault();
      onSubmit();
    }
  };

  return (
    <div className="relative">
      <textarea
        ref={ref}
        value={value}
        rows={3}
        maxLength={4000}
        readOnly={busy}
        aria-label={ariaLabel}
        placeholder={placeholder}
        className={cn(textareaClass, "block min-h-[5.5rem] resize-y pr-11")}
        onChange={(e) => {
          onChange(e.target.value);
          sync(e.target.value, e.target.selectionStart);
        }}
        onKeyDown={onKeyDown}
        onClick={(e) => sync(value, e.currentTarget.selectionStart)}
        // Closed a moment after the box loses focus (a click on the list lands first), unless it has focus again by then.
        onBlur={() => setTimeout(() => document.activeElement !== ref.current && setQuery(null), 150)}
      />
      <button
        type="button"
        onClick={startMention}
        aria-label="Mention someone"
        title="Mention someone"
        className="absolute right-2 top-2 grid size-8 place-items-center rounded-lg text-slate-500 hover:bg-brand-50 hover:text-brand-600"
      >
        <AtSign className="size-4" />
      </button>
      {open && (
        <ul
          role="listbox"
          aria-label="People to mention"
          className="absolute left-0 right-0 top-full z-20 mt-1.5 max-h-72 overflow-y-auto rounded-xl border border-line bg-white p-1.5 shadow-lg shadow-slate-900/5"
        >
          {matches.map((p, i) => (
            <li
              key={p.id}
              role="option"
              aria-selected={i === active}
              onMouseDown={(e) => {
                e.preventDefault();
                pick(p);
              }}
              onMouseEnter={() => setActive(i)}
              className={cn("flex items-center gap-3 rounded-lg px-3 py-2 text-[0.9375rem]", i === active && "bg-brand-50")}
            >
              <Initials name={p.name} />
              <span className="min-w-0 flex-1">
                <span className="block truncate font-medium text-ink">{p.name}</span>
                <span className="block truncate text-[0.8125rem] text-muted">{roleLabel(p.role, p.roleName)}</span>
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** A person's initials in a lavender circle. */
export function Initials({ name, className }: { name: string; className?: string }) {
  const initials = name
    .split(/\s+/)
    .filter(Boolean)
    .map((w) => w[0]!.toUpperCase())
    .slice(0, 2)
    .join("");
  return (
    <span className={cn("grid size-8 shrink-0 place-items-center rounded-full bg-brand-100 text-[0.75rem] font-semibold text-brand-700", className)} aria-hidden>
      {initials}
    </span>
  );
}
