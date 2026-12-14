import type { SpaceNode } from "@pmis/shared";
import { Box, ChevronRight } from "lucide-react";
import { type ReactNode, useLayoutEffect, useRef, useState } from "react";
import { cn } from "@/lib/cn";
import { FLOATING_SHADOW } from "../scene-utils";
import { useLabels } from "@/lib/labels";

/** One step of the path: a location node. */
export interface Crumb {
  id: string;
  name: string;
  nodeType: string;
}

export interface BreadcrumbsProps {
  /** From the top of the tree down to the selection, the selection last; empty when nothing is selected. */
  trail: Crumb[];
  /** The first crumb, which goes back to the whole model: the project's name. */
  rootLabel: string;
  /** A crumb selects its node; null goes back to the whole model. */
  onSelect: (nodeId: string | null) => void;
  className?: string;
}

/** Crumbs shown in full before the middle ones fold into "...". */
const MAX_SHOWN = 4;
/**
 * How much the path gives up when it does not fit its room, step by step: 0 nothing, 1 the project's name (its icon
 * stays, the name is its tooltip), 2 the middle crumbs fold into "..." leaving the last two, 3 leaving the last one.
 */
const FOLD_STEPS = 3;
/** The element whose width is the path's room (the bar over the canvas); without one, the path's parent. */
export const CRUMBS_ROOM = "data-crumbs-room";
/** The path from the top of the tree to a node, the node last: for the breadcrumbs from the model's nodes. */
export function trailOf(nodes: readonly SpaceNode[], nodeId: string | null): Crumb[] {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const trail: Crumb[] = [];
  for (let n = nodeId ? byId.get(nodeId) : undefined; n; n = n.parentId ? byId.get(n.parentId) : undefined) {
    trail.unshift({ id: n.id, name: n.name, nodeType: n.nodeType });
  }
  return trail;
}

/**
 * The path to the selection, for example Whitefield > Tower 1 > Floor 3, on a frosted pill over the 3D view. Each crumb
 * before the last steps back to its node; a long path folds its middle into "..." until clicked.
 */
export function Breadcrumbs({ trail, rootLabel, onSelect, className }: BreadcrumbsProps): ReactNode {
  const L = useLabels();
  const [unfolded, setUnfolded] = useState(false);
  const nav = useRef<HTMLElement>(null);
  // Squeezed (a tablet beside the panel), the path folds a step at a time until no name is cut short.
  const [squeeze, setSqueeze] = useState(0);
  const [room, setRoom] = useState(0);
  useLayoutEffect(() => {
    const el = nav.current;
    const box = el?.closest(`[${CRUMBS_ROOM}]`) ?? el?.parentElement;
    if (!box) return;
    const watch = new ResizeObserver(() => setRoom(Math.round(box.clientWidth)));
    watch.observe(box);
    return () => watch.disconnect();
  }, []);
  // A new path or new room: start from the whole path again.
  const fit = `${trail.map((c) => c.id).join("/")}|${room}|${unfolded}`;
  const [fitted, setFitted] = useState(fit);
  if (fitted !== fit) {
    setFitted(fit);
    setSqueeze(0);
  }
  useLayoutEffect(() => {
    const el = nav.current;
    if (!el || squeeze >= FOLD_STEPS) return;
    const cut = [...el.querySelectorAll<HTMLElement>("[data-crumb-text]")].some((t) => t.scrollWidth > t.clientWidth + 1);
    if (cut || el.scrollWidth > el.clientWidth + 1) setSqueeze((n) => n + 1);
  }, [squeeze, fit]);

  const keep = squeeze >= 3 ? 1 : 2;
  const folds = !unfolded && (squeeze >= 2 ? trail.length > keep : trail.length > MAX_SHOWN);
  const shown = folds ? (squeeze >= 2 ? [null, ...trail.slice(-keep)] : [trail[0]!, null, ...trail.slice(-2)]) : trail;
  const rootIconOnly = squeeze >= 1 && trail.length > 0;
  return (
    <nav
      ref={nav}
      data-label-obstacle
      aria-label="Location path"
      className={cn("inline-flex max-w-full items-center rounded-full bg-white/95 py-1 pl-1 pr-1.5 ring-1 ring-black/[0.06] backdrop-blur", FLOATING_SHADOW, className)}
    >
      <ol className="flex min-w-0 items-center gap-0.5 text-[0.8125rem]">
        <li className="flex min-w-0 items-center">
          <CrumbButton current={trail.length === 0} onClick={() => onSelect(null)} title={rootIconOnly ? `${rootLabel}: the whole model` : "The whole model"}>
            <Box className="size-3.5 shrink-0" aria-hidden />
            {rootIconOnly ? <span className="sr-only">{rootLabel}</span> : <span data-crumb-text className="truncate">{rootLabel}</span>}
          </CrumbButton>
        </li>
        {shown.map((c, i) => (
          <li key={c?.id ?? "fold"} className="flex min-w-0 items-center gap-0.5">
            <ChevronRight className="size-3.5 shrink-0 text-slate-400" aria-hidden />
            {c === null ? (
              <button
                type="button"
                onClick={() => setUnfolded(true)}
                aria-label={`Show ${trail.length - (shown.length - 1)} more`}
                className="shrink-0 rounded-full px-2 py-1 font-medium text-muted transition-colors hover:bg-slate-100 hover:text-ink"
              >
                ...
              </button>
            ) : (
              <CrumbButton current={i === shown.length - 1} onClick={() => onSelect(c.id)} title={`${L(c.nodeType)}: ${c.name}`}>
                <span data-crumb-text className="truncate">
                  {c.name}
                </span>
              </CrumbButton>
            )}
          </li>
        ))}
      </ol>
    </nav>
  );
}

function CrumbButton({ current, onClick, title, children }: { current: boolean; onClick: () => void; title: string; children: ReactNode }) {
  if (current) {
    return (
      <span aria-current="page" title={title} className="flex min-w-0 items-center gap-1.5 rounded-full bg-brand-50 px-2.5 py-1 font-semibold text-brand-700">
        {children}
      </span>
    );
  }
  return (
    <button
      type="button"
      onClick={onClick}
      title={title}
      className="flex min-w-0 max-w-[14rem] items-center gap-1.5 rounded-full px-2.5 py-1 font-medium text-muted transition-colors hover:bg-slate-100 hover:text-ink focus-visible:outline-2 focus-visible:outline-brand-500"
    >
      {children}
    </button>
  );
}
