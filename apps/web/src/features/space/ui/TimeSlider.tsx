import { Pause, Play } from "lucide-react";
import { type KeyboardEvent, type PointerEvent, type ReactNode, type RefObject, useEffect, useMemo, useRef, useState } from "react";
import { cn } from "@/lib/cn";
import { FLOATING_SHADOW } from "../scene-utils";
import { formatDate, formatPercent } from "@/lib/format";
import { signedPoints, varianceOf, varianceTone } from "./panel-rows";

export interface TimeSliderProps {
  /** The timeline's frame dates (YYYY-MM-DD) in order: month ends, plus today. */
  frames: string[];
  /** The frame shown, one of `frames`. */
  at: string;
  /** Today (YYYY-MM-DD), marked on the track; work after it is plan only. */
  today: string;
  onChange: (date: string) => void;
  playing: boolean;
  onPlayToggle: () => void;
  /** Figures of the frame shown, on the right (TimelineSummary). */
  summary?: ReactNode;
  className?: string;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const DAY_MS = 86_400_000;
const toMs = (iso: string) => Date.parse(`${iso}T00:00:00Z`);
const parts = (iso: string) => ({ year: Number(iso.slice(0, 4)), month: Number(iso.slice(5, 7)) - 1 });

/** Room a month name needs on the track, with its year: "Jan '27". */
const LABEL_PX = 46;

/** Months between labels so they never crowd on a track `width` pixels wide: 1, 2, 3, 6 or 12. */
function labelStep(months: number, width: number): number {
  const perMonth = width / Math.max(1, months);
  return [1, 2, 3, 6, 12].find((step) => step * perMonth >= LABEL_PX) ?? 12;
}

/**
 * The time slider of the model timeline, like a media scrubber: play and pause, a track with a tick at each month and
 * the months named, today marked, the part replayed filled in violet, and a thumb that glides between frames (and
 * follows the pointer while dragged). Keyboard on the track: arrows step a frame (a month), Home and End jump to the
 * ends, Space plays or pauses. Controlled: the page owns the date and the playing state.
 */
export function TimeSlider({ frames, at, today, onChange, playing, onPlayToggle, summary, className }: TimeSliderProps): ReactNode {
  const trackRef = useRef<HTMLDivElement>(null);
  const width = useWidth(trackRef);
  const [drag, setDrag] = useState<number | null>(null);
  const [hover, setHover] = useState<{ x: number; date: string } | null>(null);

  const first = frames[0] ?? today;
  const last = frames.at(-1) ?? today;
  const span = Math.max(DAY_MS, toMs(last) - toMs(first));
  /** Position on the track, 0-1, by date: the today frame sits between its month ends. */
  const posOf = (iso: string) => Math.min(1, Math.max(0, (toMs(iso) - toMs(first)) / span));
  /** The frame shown; a date between frames counts as the nearest one. */
  const index = frames.includes(at) ? frames.indexOf(at) : Math.max(0, frames.indexOf(nearestTo(frames, at)));

  const ticks = useMemo(() => {
    const ends = frames.filter((f) => f !== today || isMonthEnd(f));
    const step = labelStep(ends.length, width);
    const all = ends.map((f) => {
      const { year, month } = parts(f);
      return { date: f, label: month % step === 0 ? MONTHS[month]! : null, year: (month === 0 || f === ends[0]) && month % step === 0 ? String(year) : null };
    });
    // A label with its year is wider: drop the next label when it would run into it ("Apr '26" then "May").
    const start = toMs(frames[0] ?? today);
    const range = Math.max(DAY_MS, toMs(frames.at(-1) ?? today) - start);
    let end = -Infinity;
    return all.map((t) => {
      if (!t.label) return t;
      // Where the label sits: its mid-month on the track, kept within the track as posOf keeps it.
      const centre = Math.min(1, Math.max(0, (toMs(`${t.date.slice(0, 8)}15`) - start) / range)) * width;
      const half = (t.year ? LABEL_PX : LABEL_PX - 18) / 2;
      if (centre - half < end + 4) return { ...t, label: null, year: null };
      end = centre + half;
      return t;
    });
  }, [frames, today, width]);

  const nearest = (fraction: number) => {
    const ms = toMs(first) + fraction * span;
    let best = frames[0]!;
    for (const f of frames) if (Math.abs(toMs(f) - ms) < Math.abs(toMs(best) - ms)) best = f;
    return best;
  };
  const fractionAt = (clientX: number) => {
    const r = trackRef.current!.getBoundingClientRect();
    return Math.min(1, Math.max(0, (clientX - r.left) / r.width));
  };

  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    if (!frames.length || e.button !== 0) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    e.currentTarget.focus();
    if (playing) onPlayToggle();
    const f = fractionAt(e.clientX);
    setDrag(f);
    const date = nearest(f);
    if (date !== at) onChange(date);
  };
  const onPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    if (!frames.length) return;
    const f = fractionAt(e.clientX);
    setHover({ x: f, date: nearest(f) });
    if (drag === null) return;
    setDrag(f);
    const date = nearest(f);
    if (date !== at) onChange(date);
  };
  const endDrag = () => setDrag(null);

  const onKeyDown = (e: KeyboardEvent) => {
    const go = (i: number) => {
      e.preventDefault();
      // Stepping by hand takes over from playback, as dragging does.
      if (playing) onPlayToggle();
      const date = frames[Math.min(frames.length - 1, Math.max(0, i))];
      if (date && date !== at) onChange(date);
    };
    if (e.key === "ArrowRight" || e.key === "ArrowUp") go(index + 1);
    else if (e.key === "ArrowLeft" || e.key === "ArrowDown") go(index - 1);
    else if (e.key === "PageUp") go(index + 12);
    else if (e.key === "PageDown") go(index - 12);
    else if (e.key === "Home") go(0);
    else if (e.key === "End") go(frames.length - 1);
    else if (e.key === " " || e.key === "Spacebar") {
      e.preventDefault();
      onPlayToggle();
    }
  };

  const thumb = drag ?? posOf(at);
  /** The month tick of the frame shown, named in bold. */
  const current = ticks.find((t) => t.date >= at)?.date;
  const todayPos = posOf(today);
  const future = at > today;
  const { year, month } = parts(at);

  return (
    <div data-label-obstacle className={cn("@container rounded-2xl bg-white/95 ring-1 ring-black/[0.06] backdrop-blur", FLOATING_SHADOW, className)}>
      {/* Narrow (beside the panel on a tablet): the summary goes first, then the date label; the track keeps its room. */}
      <div className="flex items-center gap-3 px-3 py-2.5 @lg:gap-5 @lg:pr-5">
        <button
          type="button"
          onClick={onPlayToggle}
          aria-label={playing ? "Pause" : "Play"}
          aria-pressed={playing}
          className="grid size-11 shrink-0 place-items-center rounded-full bg-brand-600 text-white shadow-md shadow-brand-600/30 transition-[background-color,transform] duration-150 hover:bg-brand-700 active:scale-95 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500"
        >
          {playing ? <Pause className="size-[1.125rem] fill-current" /> : <Play className="ml-0.5 size-[1.125rem] fill-current" />}
        </button>

        <div className="shrink-0 @md:w-[7.5rem]" aria-live="polite">
          <p className="tabular text-[1.0625rem] font-semibold leading-tight text-ink">
            {MONTHS[month]} {year}
          </p>
          <p className={cn("mt-0.5 hidden items-center gap-1 text-xs @md:flex", future ? "text-brand-600" : "text-muted")}>
            {at === today ? (
              <>
                <span className="size-1.5 rounded-full bg-brand-600" aria-hidden /> Today
              </>
            ) : future ? (
              "Plan only"
            ) : (
              formatDate(at)
            )}
          </p>
        </div>

        <div
          ref={trackRef}
          role="slider"
          tabIndex={0}
          aria-label="Timeline date"
          aria-valuemin={0}
          aria-valuemax={Math.max(0, frames.length - 1)}
          aria-valuenow={index}
          aria-valuetext={`${formatDate(at)}${at === today ? ", today" : future ? ", plan only" : ""}`}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={endDrag}
          onPointerCancel={endDrag}
          onPointerLeave={() => setHover(null)}
          onKeyDown={onKeyDown}
          className="group relative h-12 min-w-[10rem] flex-1 cursor-pointer touch-none select-none outline-none"
        >
          {/* Rail, the plan-only stretch after today, and the replayed part. */}
          <div className="absolute inset-x-0 top-[1.125rem] h-1.5 rounded-full bg-slate-200/80">
            <div
              className="absolute inset-y-0 right-0 rounded-r-full bg-[repeating-linear-gradient(135deg,transparent_0_3px,rgb(148_163_184/0.35)_3px_5px)]"
              style={{ left: `${todayPos * 100}%` }}
            />
            <div
              className={cn(
                "absolute inset-y-0 left-0 rounded-full bg-gradient-to-r from-brand-200 to-brand-600",
                drag === null && "transition-[width] duration-300 ease-out motion-reduce:transition-none",
              )}
              style={{ width: `${thumb * 100}%` }}
            />
          </div>

          {/* A tick at each month end (a frame), the month's name over the middle of its month; the year beside January
              and the first month. */}
          {ticks.map((t) => (
            <div key={t.date} className="pointer-events-none">
              <div
                className={cn("absolute top-[1.625rem] w-px -translate-x-1/2", t.label ? "h-1.5 bg-slate-300" : "h-1 bg-slate-200")}
                style={{ left: `${posOf(t.date) * 100}%` }}
              />
              {t.label && (
                <p
                  className={cn(
                    "absolute top-[2.125rem] -translate-x-1/2 whitespace-nowrap text-center text-[0.6875rem] leading-none",
                    t.date === current ? "font-semibold text-ink" : "text-slate-400",
                  )}
                  style={{ left: `${posOf(`${t.date.slice(0, 8)}15`) * 100}%` }}
                >
                  {t.label}
                  {t.year && <span className="ml-0.5 font-medium text-slate-400">&rsquo;{t.year.slice(2)}</span>}
                </p>
              )}
            </div>
          ))}

          {/* Today. */}
          <div className="pointer-events-none absolute top-0 -translate-x-1/2" style={{ left: `${todayPos * 100}%` }} aria-hidden>
            <p className="whitespace-nowrap rounded-full bg-brand-50 px-1.5 text-[0.625rem] font-semibold uppercase leading-[0.875rem] tracking-wide text-brand-700">
              Today
            </p>
            <div className="mx-auto h-3 w-0.5 rounded-full bg-brand-600/70" />
          </div>

          {/* Hover read-out. */}
          {hover && drag === null && hover.date !== at && (
            <div
              className="pointer-events-none absolute -top-7 -translate-x-1/2 whitespace-nowrap rounded-md bg-slate-900/85 px-2 py-0.5 text-[0.6875rem] font-medium text-white shadow"
              style={{ left: `${posOf(hover.date) * 100}%` }}
            >
              {formatDate(hover.date)}
            </div>
          )}

          {/* Thumb. */}
          <div
            className={cn(
              "pointer-events-none absolute top-[1.3125rem] -translate-x-1/2 -translate-y-1/2",
              drag === null && "transition-[left] duration-300 ease-out motion-reduce:transition-none",
            )}
            style={{ left: `${thumb * 100}%` }}
            aria-hidden
          >
            <div
              className={cn(
                "size-[1.125rem] rounded-full border-[3px] border-white bg-brand-600 shadow-[0_1px_4px_rgb(15_23_42/0.35)] ring-1 ring-brand-600/20 transition-transform duration-150",
                drag !== null ? "scale-125" : "group-hover:scale-110 group-focus-visible:ring-4 group-focus-visible:ring-brand-200",
              )}
            />
          </div>
        </div>

        {summary && <div className="hidden shrink-0 border-l border-line pl-5 @3xl:block">{summary}</div>}
      </div>
    </div>
  );
}

/** The last day of its month. */
function isMonthEnd(iso: string): boolean {
  return new Date(toMs(iso) + DAY_MS).getUTCDate() === 1;
}

/**
 * The figures of the frame shown, for the slider's summary slot: achieved and planned by that date, with their gap.
 * Achieved stops at today; after it only the plan moves. The gap is amber past the delayed threshold, as everywhere.
 */
export function TimelineSummary({
  achieved,
  planned,
  delayedPts,
}: {
  achieved: number | null;
  planned: number | null;
  /** Points behind plan that count as delayed (company settings). */ delayedPts: number;
}): ReactNode {
  const gap = varianceOf(achieved, planned);
  const tone = gap === null ? null : varianceTone(gap, delayedPts);
  return (
    <dl className="flex items-center gap-5 text-xs">
      <div>
        <dt className="flex items-center gap-1.5 text-muted">
          <span className="size-2 rounded-full bg-brand-600" aria-hidden /> Achieved
        </dt>
        <dd className="tabular mt-0.5 text-[0.9375rem] font-semibold text-ink">{formatPercent(achieved)}</dd>
      </div>
      <div>
        <dt className="flex items-center gap-1.5 text-muted">
          <span className="size-2 rounded-full border-2 border-slate-400" aria-hidden /> Planned
        </dt>
        <dd className="tabular mt-0.5 text-[0.9375rem] font-semibold text-ink">{formatPercent(planned)}</dd>
      </div>
      {gap !== null && (
        <div>
          <dt className="text-muted">Gap</dt>
          <dd className={cn("tabular mt-0.5 text-[0.9375rem] font-semibold", tone === "warn" ? "text-warn" : tone === "ok" ? "text-ok" : "text-ink")}>
            {signedPoints(gap)} pts
          </dd>
        </div>
      )}
    </dl>
  );
}

/** The width of an element in pixels, kept up to date as it resizes. */
function useWidth(ref: RefObject<HTMLElement | null>): number {
  const [width, setWidth] = useState(600);
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(([entry]) => setWidth(entry!.contentRect.width));
    ro.observe(el);
    return () => ro.disconnect();
  }, [ref]);
  return width;
}

/** The frame closest in time to a date. */
function nearestTo(frames: string[], iso: string): string {
  const ms = toMs(iso);
  return frames.reduce((best, f) => (Math.abs(toMs(f) - ms) < Math.abs(toMs(best) - ms) ? f : best), frames[0] ?? iso);
}
