/**
 * UI kit. Visual language follows the product owner's chosen reference (clean white dashboard, violet accent,
 * pastel stat tiles, outlined pill actions). Keep new screens on these components.
 */
import { AlertTriangle, ChevronRight, EyeOff, FileText, Loader2, Lock, type LucideIcon } from "lucide-react";
import { type ButtonHTMLAttributes, forwardRef, type InputHTMLAttributes, type ReactNode, type SelectHTMLAttributes, cloneElement, isValidElement, useId, useState } from "react";
import { cn } from "@/lib/cn";

type Variant = "primary" | "secondary" | "ghost" | "danger" | "pill";

export const Button = forwardRef<HTMLButtonElement, ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; size?: "sm" | "md"; loading?: boolean }>(
  ({ className, variant = "secondary", size = "md", loading, disabled, children, ...props }, ref) => (
    <button
      ref={ref}
      disabled={disabled || loading}
      className={cn(
        "inline-flex items-center justify-center gap-2 font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500 disabled:cursor-not-allowed disabled:opacity-50",
        variant === "pill" ? "rounded-full" : "rounded-lg",
        size === "sm" ? "h-8 px-3 text-[0.8125rem]" : "h-10 px-4 text-[0.9375rem]",
        variant === "primary" && "bg-brand-600 text-white hover:bg-brand-700",
        variant === "secondary" && "border border-line bg-white text-ink hover:border-slate-300 hover:bg-slate-50",
        variant === "ghost" && "text-muted hover:bg-slate-100 hover:text-ink",
        variant === "danger" && "bg-bad text-white hover:bg-red-700",
        variant === "pill" && "border border-line bg-white text-brand-600 hover:border-brand-200 hover:bg-brand-50",
        className,
      )}
      {...props}
    >
      {loading && <Loader2 className="size-4 animate-spin" />}
      {children}
    </button>
  ),
);
Button.displayName = "Button";

/** Outlined pill with a chevron, for secondary navigation actions ("See detail >"). */
export function PillAction({ children, ...props }: ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <Button variant="pill" size="sm" {...props}>
      {children}
      <ChevronRight className="size-4" />
    </Button>
  );
}

export const Input = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement>>(({ className, ...props }, ref) => (
  <input
    ref={ref}
    className={cn(
      "h-10 w-full rounded-lg border border-line bg-white px-3 text-[0.9375rem] text-ink placeholder:text-slate-400 focus:border-brand-500 focus:outline-none focus:ring-3 focus:ring-brand-100 disabled:cursor-not-allowed disabled:bg-slate-50 disabled:text-muted",
      className,
    )}
    {...props}
  />
));
Input.displayName = "Input";

export const Select = forwardRef<HTMLSelectElement, SelectHTMLAttributes<HTMLSelectElement>>(({ className, children, ...props }, ref) => (
  <select
    ref={ref}
    className={cn(
      "h-10 w-full rounded-lg border border-line bg-white px-3 text-[0.9375rem] text-ink focus:border-brand-500 focus:outline-none focus:ring-3 focus:ring-brand-100 disabled:cursor-not-allowed disabled:bg-slate-50 disabled:text-muted",
      className,
    )}
    {...props}
  >
    {children}
  </select>
));
Select.displayName = "Select";

/**
 * A `Select` of tree nodes (locations): the open list indents each option by its depth, the closed control shows the
 * chosen name alone, without the indent. A native select shows the chosen option's own text, so that option drops its
 * indent while the list is closed.
 */
export function TreeSelect({
  options,
  value,
  onChange,
  children,
  ...props
}: Omit<SelectHTMLAttributes<HTMLSelectElement>, "onChange" | "value"> & {
  options: readonly { value: string; label: ReactNode; depth: number }[];
  value: string;
  onChange: (value: string) => void;
  /** Options before the tree, such as "Choose". */
  children?: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  return (
    <Select
      {...props}
      value={value}
      onChange={(e) => {
        setOpen(false);
        onChange(e.target.value);
      }}
      // The list opens on a press or from the keyboard; the indent is back before it draws.
      onMouseDown={() => setOpen(true)}
      onKeyDown={(e) => {
        if (e.key === " " || e.key === "Enter" || (e.altKey && (e.key === "ArrowDown" || e.key === "ArrowUp"))) setOpen(true);
      }}
      onBlur={() => setOpen(false)}
    >
      {children}
      {options.map((o) => (
        <option key={o.value} value={o.value}>
          {o.value === value && !open ? "" : "\u00a0".repeat(o.depth * 3)}
          {o.label}
        </option>
      ))}
    </Select>
  );
}

/**
 * `htmlFor`: the field holds more than one control, so the label names the one with this id instead of wrapping them.
 * `noteId`: the id of the hint or error, for a control that sets its own `aria-describedby` (with `htmlFor`).
 */
export function Field({
  label,
  hint,
  error,
  htmlFor,
  noteId: givenNoteId,
  className,
  children,
}: {
  label: string;
  hint?: ReactNode;
  error?: string;
  htmlFor?: string;
  noteId?: string;
  className?: string;
  children: ReactNode;
}) {
  // The hint or error describes the control (aria-describedby); it is not part of its name.
  const autoNoteId = useId();
  const noteId = givenNoteId ?? autoNoteId;
  const text = error ?? hint;
  const note = text ? (
    <span id={noteId} className={cn("mt-1 block text-[0.8125rem]", error ? "text-bad" : "text-muted")}>
      {text}
    </span>
  ) : null;
  const described = text && isValidElement<{ "aria-describedby"?: string }>(children) ? cloneElement(children, { "aria-describedby": [children.props["aria-describedby"], noteId].filter(Boolean).join(" ") }) : children;
  if (htmlFor) {
    return (
      <div className={className}>
        <label htmlFor={htmlFor} className="mb-1.5 block text-sm font-medium text-ink">
          {label}
        </label>
        {children}
        {note}
      </div>
    );
  }
  return (
    <div className={className}>
      <label className="block">
        <span className="mb-1.5 block text-sm font-medium text-ink">{label}</span>
        {described}
      </label>
      {note}
    </div>
  );
}

export function Card({ id, className, children }: { id?: string; className?: string; children: ReactNode }) {
  return (
    <section id={id} className={cn("rounded-xl border border-line bg-white", className)}>
      {children}
    </section>
  );
}

/** Section title row inside a card. */
export function CardHeader({ title, subtitle, actions }: { title: ReactNode; subtitle?: ReactNode; actions?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-start justify-between gap-4 px-7 pb-2 pt-6">
      <div>
        <h2 className="text-xl font-semibold text-ink">{title}</h2>
        {subtitle && <p className="mt-1 text-sm text-muted">{subtitle}</p>}
      </div>
      {actions && <div className="flex min-w-0 max-w-full shrink-0 items-center gap-2">{actions}</div>}
    </div>
  );
}

export function CardBody({ className, children }: { className?: string; children: ReactNode }) {
  return <div className={cn("px-7 pb-7 pt-4", className)}>{children}</div>;
}

type Tone = "neutral" | "brand" | "ok" | "warn" | "bad" | "ai";
export function Badge({ tone = "neutral", children, className }: { tone?: Tone; children: ReactNode; className?: string }) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 whitespace-nowrap rounded-full px-2.5 py-0.5 text-[0.8125rem] font-medium",
        tone === "neutral" && "bg-slate-100 text-slate-700",
        tone === "brand" && "bg-brand-50 text-brand-700",
        tone === "ok" && "bg-green-50 text-green-700",
        tone === "warn" && "bg-amber-50 text-amber-700",
        tone === "bad" && "bg-red-50 text-red-700",
        tone === "ai" && "bg-ai-soft text-ai",
        className,
      )}
    >
      {children}
    </span>
  );
}

/** Thick lavender track, violet fill, optional plan marker. */
export function ProgressBar({ value, planned, className }: { value: number; planned?: number; className?: string }) {
  const v = Math.max(0, Math.min(100, value));
  return (
    <div className={cn("relative h-2.5 w-full overflow-hidden rounded-full bg-brand-100", className)}>
      <div className="h-full rounded-full bg-brand-600" style={{ width: `${v}%` }} />
      {planned !== undefined && (
        <div
          className="absolute top-0 h-full w-0.5 bg-ink/70"
          style={{ left: `calc(${Math.max(0, Math.min(100, planned))}% - 1px)` }}
          title={`Planned ${planned.toFixed(1)}%`}
        />
      )}
    </div>
  );
}

export type TileTone = "lavender" | "blue" | "mint" | "peach";
const tileBg: Record<TileTone, string> = {
  lavender: "bg-tile-lavender",
  blue: "bg-tile-blue",
  mint: "bg-tile-mint",
  peach: "bg-tile-peach",
};

/** Pastel stat tile: grey label, bold value. `small` for a strip of figures in a narrow panel, one line each, truncated. */
export function StatTile({
  label,
  value,
  sub,
  tone = "lavender",
  valueTone,
  small,
}: {
  label: string;
  value: ReactNode;
  sub?: ReactNode;
  tone?: TileTone;
  valueTone?: "ok" | "warn" | "bad" | "ai";
  small?: boolean;
}) {
  return (
    <div className={cn("rounded-xl", small ? "min-w-0 px-3 py-2.5" : "px-6 py-5", tileBg[tone])}>
      <p className={small ? "truncate text-[0.75rem] font-medium text-muted" : "text-[0.9375rem] text-muted"}>{label}</p>
      <p
        className={cn(
          "tabular font-semibold text-ink",
          small ? "mt-0.5 truncate text-lg" : "mt-1.5 text-[1.375rem]",
          valueTone === "ok" && "text-ok",
          valueTone === "warn" && "text-warn",
          valueTone === "bad" && "text-bad",
          valueTone === "ai" && "text-ai",
        )}
      >
        {value}
      </p>
      {sub && <p className={small ? "truncate text-[0.75rem] text-muted" : "mt-1 text-[0.8125rem] text-muted"}>{sub}</p>}
    </div>
  );
}

/** Look of a segmented control, shared by the button toggle below and by link tabs that switch routes. */
export const segmentedTrack = "inline-flex rounded-xl border border-line bg-white p-1";
export const segmentedItem = (active: boolean) => cn("rounded-lg px-4 py-1.5 text-sm font-medium transition-colors", active ? "bg-brand-600 text-white" : "text-ink hover:bg-slate-50");

/** Pill segmented toggle with a filled violet active segment. */
export function Segmented<T extends string>({ value, options, onChange, className }: { value: T; options: { value: T; label: ReactNode }[]; onChange: (v: T) => void; className?: string }) {
  return (
    // Too wide for a phone, the choices scroll inside the track instead of widening the page.
    <div className={cn(segmentedTrack, "max-w-full overflow-x-auto", className)} role="tablist">
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          role="tab"
          aria-selected={o.value === value}
          onClick={() => onChange(o.value)}
          className={cn(segmentedItem(o.value === value), "shrink-0 whitespace-nowrap")}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function Spinner({ className }: { className?: string }) {
  return <Loader2 className={cn("size-5 animate-spin text-muted", className)} />;
}

export function PageLoading() {
  return (
    <div className="flex h-64 items-center justify-center">
      <Spinner />
    </div>
  );
}

/**
 * An error in a red note. `compact` is the inline form beside a form that was refused: smaller, with a warning icon (a
 * lock when `locked`: something not ours to change), announced as an alert, and `children` for what to do next.
 */
export function ErrorNote({ error, compact, locked, children }: { error: unknown; compact?: boolean; locked?: boolean; children?: ReactNode }) {
  const msg = typeof error === "string" ? error : error instanceof Error ? error.message : "Something went wrong";
  if (!compact) {
    return (
      <div className="rounded-xl border border-red-200 bg-red-50 px-5 py-4 text-sm text-red-800">
        {msg}
        {children && <div className="mt-1 text-red-700">{children}</div>}
      </div>
    );
  }
  const Icon = locked ? Lock : AlertTriangle;
  return (
    <div role="alert" className="flex items-start gap-2.5 rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-[0.8125rem] text-red-800">
      <Icon className="mt-0.5 size-4 shrink-0" />
      <div className="min-w-0">
        <p className="font-medium">{msg}</p>
        {children && <div className="mt-1 text-red-700">{children}</div>}
      </div>
    </div>
  );
}

/** Dashed box with a lavender circular icon. */
export function EmptyState({ title, body, action, icon: Icon = FileText }: { title: string; body?: string; action?: ReactNode; icon?: LucideIcon }) {
  return (
    <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-brand-200 bg-white px-6 py-14 text-center">
      <div className="mb-5 grid size-16 place-items-center rounded-full bg-brand-100 text-brand-600">
        <Icon className="size-7" />
      </div>
      <p className="text-xl font-semibold text-ink">{title}</p>
      {body && <p className="mt-2 max-w-md text-[0.9375rem] text-muted">{body}</p>}
      {action && <div className="mt-6">{action}</div>}
    </div>
  );
}

/**
 * In place of a screen or card whose content is money the signed-in role does not see (field visibility, ADR 0019):
 * says so once, instead of showing blanks or zeros.
 */
export function HiddenForRole({ title, body }: { title: string; body?: string }) {
  return (
    <Card>
      <CardBody>
        <EmptyState icon={EyeOff} title={title} body={body ?? "Your role does not show these amounts. Ask an admin if you need them."} />
      </CardBody>
    </Card>
  );
}
