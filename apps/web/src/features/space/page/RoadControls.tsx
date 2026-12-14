import type { CrossSection } from "@pmis/shared";
import { Layers2, Mountain, Navigation, Scissors, Satellite } from "lucide-react";
import { type ReactNode, useMemo } from "react";
import { cn } from "@/lib/cn";
import { useLabels } from "@/lib/labels";
import { FLOATING_SHADOW } from "../scene-utils";
import { layerTint } from "../road/ribbon-material";
import { PillButton, PillDivider, PillGroup } from "./chrome";

/** What the ground under the road shows: flat neutral ground, the terrain, or satellite imagery on the terrain. */
export type RoadGround = "flat" | "terrain" | "satellite";

/**
 * The road's layers as chips, top course first as the section reads, each with its colour in the scene. A chip shows
 * or hides its layer; the last one shown cannot be hidden (an empty road says nothing). A click with Alt shows that
 * layer alone.
 */
export function LayerChips({ crossSection, visible, onChange, className }: { crossSection: CrossSection; visible: string[]; onChange: (layers: string[]) => void; className?: string }): ReactNode {
  const L = useLabels();
  const all = crossSection.layers.map((l) => l.layer);
  const tints = useMemo(() => crossSection.layers.map((_, i) => `#${layerTint(i, crossSection.layers.length).getHexString()}`), [crossSection.layers]);
  const shown = new Set(visible.length ? visible : all);
  const set = (next: Set<string>) => onChange(next.size === all.length ? [] : all.filter((k) => next.has(k)));
  return (
    <div data-label-obstacle role="group" aria-label={`${L("layer", "many")} shown`} className={cn("flex flex-wrap items-center gap-1 rounded-[1.25rem] bg-white/95 p-1 ring-1 ring-black/[0.06] backdrop-blur", FLOATING_SHADOW, className)}>
      {[...crossSection.layers].reverse().map((l) => {
        const i = all.indexOf(l.layer);
        const on = shown.has(l.layer);
        const last = on && shown.size === 1;
        return (
          <button
            key={l.layer}
            type="button"
            aria-pressed={on}
            disabled={last}
            title={last ? `${L(l.layer)} is the only ${L("layer").toLowerCase()} shown` : `${on ? "Hide" : "Show"} ${L(l.layer)} (Alt-click: only this one)`}
            onClick={(e) => {
              if (e.altKey) return set(new Set([l.layer]));
              const next = new Set(shown);
              if (on) next.delete(l.layer);
              else next.add(l.layer);
              set(next);
            }}
            className={cn(
              "flex h-8 items-center gap-2 rounded-full pl-2 pr-3 text-[0.8125rem] font-medium transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-brand-500 disabled:cursor-default",
              on ? "text-ink hover:bg-slate-50" : "text-slate-400 line-through decoration-slate-300 hover:bg-slate-50 hover:text-muted",
            )}
          >
            <span
              aria-hidden
              className={cn("size-4 rounded-full ring-1 ring-inset transition-opacity", on ? "ring-black/10" : "opacity-30 ring-black/5")}
              style={{ background: tints[i] }}
            />
            {L(l.layer)}
          </button>
        );
      })}
    </div>
  );
}

/** The corridor's tools: peel the layers apart, the section cut, fly along, and what the ground shows. */
export function RoadTools({
  peeled,
  onPeel,
  section,
  onSection,
  flying,
  onFly,
  ground,
  onGround,
  canFly,
}: {
  peeled: boolean;
  onPeel: () => void;
  section: boolean;
  onSection: () => void;
  flying: boolean;
  onFly: () => void;
  ground: RoadGround;
  onGround: (g: RoadGround) => void;
  canFly: boolean;
}): ReactNode {
  const L = useLabels();
  return (
    <PillGroup label="Model tools" className="pointer-events-auto">
      <PillButton icon={Layers2} label="Peel" pressed={peeled} onClick={onPeel} shortcut="E" testId="road-peel" />
      <PillButton icon={Scissors} label={L("section_cut")} pressed={section} onClick={onSection} shortcut="S" testId="road-section" />
      <PillButton icon={Navigation} label={flying ? "Flying" : "Fly along"} pressed={flying} onClick={onFly} shortcut="G" disabled={!canFly} testId="road-fly" />
      <PillDivider />
      <PillButton icon={Mountain} label="Terrain" iconOnly pressed={ground !== "flat"} onClick={() => onGround(ground === "flat" ? "terrain" : "flat")} />
      <PillButton icon={Satellite} label="Satellite" iconOnly pressed={ground === "satellite"} onClick={() => onGround(ground === "satellite" ? "terrain" : "satellite")} />
    </PillGroup>
  );
}
