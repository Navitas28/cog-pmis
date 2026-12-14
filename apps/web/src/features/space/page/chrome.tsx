import type { LucideIcon } from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "@/lib/cn";
import { FLOATING_SHADOW } from "../scene-utils";

/** A frosted pill holding a row of controls over the canvas, the same look as the camera views (ViewPresets). */
export function PillGroup({ label, className, children }: { label: string; className?: string; children: ReactNode }) {
  return (
    <div data-label-obstacle role="group" aria-label={label} className={cn("flex items-center rounded-full bg-white/95 p-1 ring-1 ring-black/[0.06] backdrop-blur", FLOATING_SHADOW, className)}>
      {children}
    </div>
  );
}

/**
 * A control in a PillGroup: an icon, with its name beside it unless `iconOnly` (the name is then the tooltip and
 * the accessible name). A toggle when `pressed` is given. `shortcut` is added to the tooltip.
 */
export function PillButton({
  icon: Icon,
  label,
  pressed,
  onClick,
  shortcut,
  iconOnly,
  disabled,
  testId,
  children,
}: {
  icon: LucideIcon;
  label: string;
  pressed?: boolean;
  onClick: () => void;
  shortcut?: string;
  iconOnly?: boolean;
  disabled?: boolean;
  testId?: string;
  /** Shown after the label, such as a count. */
  children?: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-pressed={pressed}
      aria-label={iconOnly ? label : undefined}
      aria-keyshortcuts={shortcut}
      title={shortcut ? `${label} (${shortcut})` : label}
      onClick={onClick}
      disabled={disabled}
      data-testid={testId}
      className={cn(
        "flex h-8 shrink-0 items-center gap-1.5 rounded-full text-[0.8125rem] font-medium transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-brand-500 disabled:pointer-events-none disabled:opacity-40",
        iconOnly ? "w-8 justify-center" : "px-3",
        pressed ? "bg-brand-600 text-white shadow-sm" : "text-muted hover:bg-brand-50 hover:text-brand-700",
      )}
    >
      <Icon className="size-4" strokeWidth={1.75} aria-hidden />
      {!iconOnly && label}
      {children}
    </button>
  );
}

/** A thin divider between controls of one PillGroup. */
export function PillDivider() {
  return <span aria-hidden className="mx-1 h-5 w-px bg-slate-200" />;
}

/** A keyboard key, for the shortcuts sheet and tooltips. */
export function Key({ children }: { children: ReactNode }) {
  return (
    <kbd className="inline-grid h-6 min-w-6 place-items-center rounded-md bg-white px-1.5 font-sans text-[0.6875rem] font-semibold text-ink shadow-[inset_0_-1px_0_rgb(15_23_42/0.12)] ring-1 ring-black/10">
      {children}
    </kbd>
  );
}
