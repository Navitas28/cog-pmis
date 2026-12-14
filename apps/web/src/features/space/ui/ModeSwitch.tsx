import { SPACE_MODES, type SpaceMode } from "@pmis/shared";
import { CalendarClock, type LucideIcon, Paintbrush, ScanEye, TrendingUp } from "lucide-react";
import { type KeyboardEvent, type ReactNode, useLayoutEffect, useRef, useState } from "react";
import { cn } from "@/lib/cn";
import { FLOATING_SHADOW } from "../scene-utils";
import { useLabels } from "@/lib/labels";
import { stepIn, useEntered } from "./motion";

/** One entry of the legend under the switch: a colour swatch (or any swatch) and what it means. */
export interface ModeLegendItem {
  label: string;
  /** A CSS colour for a plain swatch. */
  color?: string;
  /** A swatch of its own (a ring, a hatch) instead of a colour. */
  swatch?: ReactNode;
}

export interface ModeSwitchProps {
  value: SpaceMode;
  onChange: (mode: SpaceMode) => void;
  /** What the colours of the current mode mean (the scene's legend for that mode). */
  legend?: ModeLegendItem[];
  /** A line under the legend, such as the threshold the mode uses. */
  note?: ReactNode;
  className?: string;
}

/** Each mode's name: a label key where the domain has a word for it, else plain words. */
const MODES: Record<SpaceMode, { labelKey?: string; label: string; icon: LucideIcon; hint: string }> = {
  progress: { labelKey: "progress", label: "Progress", icon: Paintbrush, hint: "Coloured by work done" },
  variance: { label: "Variance", icon: TrendingUp, hint: "Work done against plan" },
  schedule: { labelKey: "schedule", label: "Schedule", icon: CalendarClock, hint: "On track, delayed or critical" },
  ai: { label: "AI vs reported", icon: ScanEye, hint: "AI estimate against reported progress" },
};

/**
 * The colour mode of the 3D view (progress, variance, schedule status, AI vs reported) as a segmented pill whose violet
 * marker glides to the chosen mode, with the legend of that mode under it. A radio group: arrow keys move the choice.
 */
export function ModeSwitch({ value, onChange, legend, note, className }: ModeSwitchProps): ReactNode {
  const L = useLabels();
  const nameOf = (m: SpaceMode) => (MODES[m].labelKey ? L(MODES[m].labelKey!) : MODES[m].label);
  const refs = useRef<Partial<Record<SpaceMode, HTMLButtonElement | null>>>({});
  const [marker, setMarker] = useState<{ left: number; width: number } | null>(null);
  useLayoutEffect(() => {
    const place = () => {
      const el = refs.current[value];
      if (el) setMarker({ left: el.offsetLeft, width: el.offsetWidth });
    };
    place();
    // Fonts and container width move the segments after the first paint.
    const parent = refs.current[value]?.parentElement;
    if (!parent || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(place);
    ro.observe(parent);
    return () => ro.disconnect();
  }, [value]);

  const onKeyDown = (e: KeyboardEvent) => {
    const step = e.key === "ArrowRight" || e.key === "ArrowDown" ? 1 : e.key === "ArrowLeft" || e.key === "ArrowUp" ? -1 : 0;
    if (!step) return;
    e.preventDefault();
    const next = stepIn(SPACE_MODES, value, step);
    onChange(next);
    refs.current[next]?.focus();
  };

  return (
    <div data-label-obstacle className={cn("w-max max-w-full rounded-2xl bg-white/95 p-1.5 ring-1 ring-black/[0.06] backdrop-blur", FLOATING_SHADOW, className)}>
      <div role="radiogroup" aria-label="Colour by" className="relative flex" onKeyDown={onKeyDown}>
        {marker && (
          <span
            aria-hidden
            className="absolute inset-y-0 rounded-xl bg-brand-600 shadow-sm shadow-brand-600/30 transition-[left,width] duration-300 ease-out motion-reduce:transition-none"
            style={{ left: marker.left, width: marker.width }}
          />
        )}
        {SPACE_MODES.map((m) => {
          const { icon: Icon, hint } = MODES[m];
          const label = nameOf(m);
          const on = m === value;
          return (
            <button
              key={m}
              ref={(el) => {
                refs.current[m] = el;
              }}
              type="button"
              role="radio"
              aria-checked={on}
              tabIndex={on ? 0 : -1}
              title={hint}
              onClick={() => onChange(m)}
              className={cn(
                "relative z-10 flex items-center gap-1.5 whitespace-nowrap rounded-xl px-3 py-1.5 text-[0.8125rem] font-medium transition-colors duration-200 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-brand-500",
                on ? "text-white" : "text-slate-600 hover:text-ink",
                !marker && on && "bg-brand-600",
              )}
            >
              <Icon className="size-3.5" aria-hidden />
              {label}
            </button>
          );
        })}
      </div>
      {legend && legend.length > 0 && <ModeLegend key={value} label={`${nameOf(value)} legend`} items={legend} note={note} />}
    </div>
  );
}

/** The legend of the current mode; it fades in when the mode changes (remounted by key). */
function ModeLegend({ label, items, note }: { label: string; items: ModeLegendItem[]; note?: ReactNode }) {
  const entered = useEntered();
  return (
    <div
      className={cn(
        "px-2 pb-1 pt-2.5 transition-all duration-300 ease-out motion-reduce:transition-none",
        entered ? "translate-y-0 opacity-100" : "-translate-y-0.5 opacity-0",
      )}
    >
      <ul className="flex flex-wrap items-center gap-x-3.5 gap-y-1.5 text-xs text-muted" aria-label={label}>
        {items.map((l) => (
          <li key={l.label} className="inline-flex items-center gap-1.5">
            {l.swatch ?? <span className="size-2.5 rounded-[3px] ring-1 ring-inset ring-black/10" style={{ background: l.color }} />}
            {l.label}
          </li>
        ))}
      </ul>
      {note && <p className="mt-1.5 text-xs text-slate-400">{note}</p>}
    </div>
  );
}
