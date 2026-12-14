import { AlertTriangle, Check, Lock, Minus, Plus } from "lucide-react";
import { type ReactNode, useId } from "react";
import { cn } from "@/lib/cn";
import { parseDecimal } from "./answers";

/**
 * Small pieces the setup wizards share: the step header, a number field with its unit and nudge buttons, a summary
 * figure, and the inline error of a save the API refused.
 */

export interface StepDef {
  key: string;
  title: string;
  /** Shown under the title once the step is done ("Tower 1", "412 m²"). */
  done?: string | null;
}

/** The steps of a wizard as a row of numbered pills; done steps can be revisited. */
export function Stepper({ steps, current, onGo }: { steps: StepDef[]; current: string; onGo: (key: string) => void }) {
  const at = steps.findIndex((s) => s.key === current);
  return (
    <ol className="flex flex-wrap items-center gap-x-2 gap-y-2" aria-label="Steps">
      {steps.map((s, i) => {
        const state = i < at ? "done" : i === at ? "current" : "next";
        return (
          <li key={s.key} className="flex items-center gap-2">
            {i > 0 && <span className={cn("hidden h-px w-6 sm:block", i <= at ? "bg-brand-500" : "bg-line")} aria-hidden />}
            <button
              type="button"
              disabled={state === "next"}
              onClick={() => onGo(s.key)}
              aria-current={state === "current" ? "step" : undefined}
              className={cn(
                "group flex items-center gap-2 rounded-full py-1 pl-1 pr-3 text-left transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500",
                state === "current" && "bg-brand-50 ring-1 ring-brand-200",
                state === "done" && "hover:bg-slate-50",
                state === "next" && "cursor-default! opacity-70",
              )}
            >
              <span
                className={cn(
                  "grid size-6 shrink-0 place-items-center rounded-full text-[0.75rem] font-semibold tabular-nums",
                  state === "current" && "bg-brand-600 text-white shadow-sm shadow-brand-600/30",
                  state === "done" && "bg-brand-100 text-brand-700",
                  state === "next" && "bg-slate-100 text-muted",
                )}
              >
                {state === "done" ? <Check className="size-3.5" strokeWidth={3} /> : i + 1}
              </span>
              <span className="leading-tight">
                <span className={cn("block text-[0.8125rem] font-semibold", state === "next" ? "text-muted" : "text-ink")}>{s.title}</span>
                {state === "done" && s.done && <span className="block max-w-40 truncate text-[0.75rem] text-muted">{s.done}</span>}
              </span>
            </button>
          </li>
        );
      })}
    </ol>
  );
}

/**
 * A decimal answer with its unit and buttons that nudge it by `step` (arrow keys too, Shift for ten steps). Typed as
 * text, so a comma works as the decimal point; the error, if any, shows under it.
 */
export function NumberField({
  label,
  value,
  onChange,
  unit,
  step,
  min,
  max,
  places,
  error,
  hint,
  id,
  className,
  onFocus,
  onBlur,
  compact,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  unit: string;
  step: number;
  min?: number;
  max?: number;
  places: number;
  error?: string;
  hint?: ReactNode;
  id?: string;
  className?: string;
  onFocus?: () => void;
  onBlur?: () => void;
  /** No visible label (a table row names it); the label still names the field. */
  compact?: boolean;
}) {
  const auto = useId();
  const fieldId = id ?? auto;
  const noteId = `${fieldId}-note`;
  const nudge = (by: number) => {
    const n = parseDecimal(value);
    const base = Number.isNaN(n) ? (min ?? 0) : n;
    let next = Math.round((base + by) * 10 ** places) / 10 ** places;
    if (min !== undefined) next = Math.max(min, next);
    if (max !== undefined) next = Math.min(max, next);
    onChange(String(next));
  };
  const note = error ?? hint;
  return (
    <div className={className}>
      {!compact && (
        <label htmlFor={fieldId} className="mb-1.5 block text-sm font-medium text-ink">
          {label}
        </label>
      )}
      <div
        className={cn(
          "flex h-10 items-center rounded-lg border bg-white transition-shadow focus-within:ring-3",
          error ? "border-bad/60 focus-within:border-bad focus-within:ring-red-100" : "border-line focus-within:border-brand-500 focus-within:ring-brand-100",
          compact && "h-9",
        )}
      >
        <button type="button" tabIndex={-1} onClick={() => nudge(-step)} className="grid h-full w-8 shrink-0 place-items-center rounded-l-lg text-muted hover:bg-slate-50 hover:text-ink" aria-hidden title={`Less (Arrow Down)`}>
          <Minus className="size-3.5" />
        </button>
        <input
          id={fieldId}
          value={value}
          inputMode="decimal"
          autoComplete="off"
          aria-label={compact ? label : undefined}
          aria-invalid={error ? true : undefined}
          aria-describedby={note ? noteId : undefined}
          onChange={(e) => onChange(e.target.value)}
          onFocus={(e) => {
            e.target.select();
            onFocus?.();
          }}
          onBlur={onBlur}
          onKeyDown={(e) => {
            if (e.key === "ArrowUp" || e.key === "ArrowDown") {
              e.preventDefault();
              nudge((e.key === "ArrowUp" ? 1 : -1) * step * (e.shiftKey ? 10 : 1));
            }
          }}
          className="h-full min-w-0 flex-1 bg-transparent text-right text-[0.9375rem] font-medium text-ink tabular-nums outline-none"
        />
        <span className="pl-1.5 pr-1 text-[0.8125rem] text-muted">{unit}</span>
        <button type="button" tabIndex={-1} onClick={() => nudge(step)} className="grid h-full w-8 shrink-0 place-items-center rounded-r-lg text-muted hover:bg-slate-50 hover:text-ink" aria-hidden title={`More (Arrow Up)`}>
          <Plus className="size-3.5" />
        </button>
      </div>
      {note && (
        <span id={noteId} className={cn("mt-1 block text-[0.8125rem]", error ? "text-bad" : "text-muted")}>
          {note}
        </span>
      )}
    </div>
  );
}

/** A figure in the summary strip. */
export function Figure({ label, value, sub, tone = "lavender" }: { label: string; value: ReactNode; sub?: ReactNode; tone?: "lavender" | "blue" | "mint" | "peach" }) {
  return (
    <div
      className={cn(
        "min-w-0 rounded-xl px-3 py-2.5",
        tone === "lavender" && "bg-tile-lavender",
        tone === "blue" && "bg-tile-blue",
        tone === "mint" && "bg-tile-mint",
        tone === "peach" && "bg-tile-peach",
      )}
    >
      <div className="truncate text-[0.75rem] font-medium text-muted">{label}</div>
      <div className="mt-0.5 truncate text-lg font-semibold text-ink tabular-nums">{value}</div>
      {sub && <div className="truncate text-[0.75rem] text-muted">{sub}</div>}
    </div>
  );
}

/** A save the API refused, inline where it happened: a lock for a shape that is not ours to change (409). */
export function SaveError({ status, message, children }: { status: number | null; message: string; children?: ReactNode }) {
  const Icon = status === 409 ? Lock : AlertTriangle;
  return (
    <div role="alert" className="flex items-start gap-2.5 rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-[0.8125rem] text-red-800">
      <Icon className="mt-0.5 size-4 shrink-0" />
      <div className="min-w-0">
        <p className="font-medium">{message}</p>
        {children && <div className="mt-1 text-red-700">{children}</div>}
      </div>
    </div>
  );
}

/** A keyboard key, for hints. */
export function Kbd({ children }: { children: ReactNode }) {
  return <kbd className="rounded border border-line bg-white px-1.5 py-px font-sans text-[0.6875rem] font-medium text-slate-600 shadow-[0_1px_0_var(--color-line)]">{children}</kbd>;
}
