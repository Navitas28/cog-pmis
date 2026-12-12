import type { ObservationTone } from "@/features/observations/observed";
import { AI_COLOR, STALE_COLOR } from "./observations";

const LOOK: Record<ObservationTone, { fill: string; ring: string; text: string; label: string }> = {
  shown: { fill: AI_COLOR, ring: "#ffffff", text: "#ffffff", label: "AI observation" },
  review: { fill: "#ffffff", ring: AI_COLOR, text: AI_COLOR, label: "AI, waiting for review" },
  stale: { fill: STALE_COLOR, ring: "#ffffff", text: "#ffffff", label: "AI, out of date" },
};

/** Legend entries for the observation pins on a map, one per kind shown, drawn like the pins themselves. */
export function ObservationLegend({ tones }: { tones: Iterable<ObservationTone> }) {
  const present = new Set(tones);
  return (
    <>
      {(["shown", "review", "stale"] as const)
        .filter((t) => present.has(t))
        .map((t) => (
          <span key={t} className="inline-flex items-center gap-1.5">
            <span
              aria-hidden
              className="flex size-4 items-center justify-center rounded-full text-[0.4375rem] font-bold leading-none"
              style={{ background: LOOK[t].fill, color: LOOK[t].text, boxShadow: `0 0 0 1.5px ${LOOK[t].ring}, 0 1px 2px rgb(15 23 42 / 0.25)` }}
            >
              AI
            </span>
            <span>{LOOK[t].label}</span>
          </span>
        ))}
    </>
  );
}
