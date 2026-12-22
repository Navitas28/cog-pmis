import { useEffect, useMemo, useState } from "react";
import { useCadDrawing } from "@/features/cad";
import { alignByTexts, type Alignment, type SheetText } from "./align";
import { OUTLINE_LAYERS, traceBlock, type Trace } from "./from-drawing";

/** A sheet that is to be placed: where it lines up, and the outline it draws for each building, by column node. */
export interface PlacedSheet {
  alignment: Alignment;
  outlines: Record<string, Trace["ring"]>;
}

/** One other sheet of the set: whether it lines up with the traced one, and the levels it shows. */
export function SheetRow({
  url,
  name,
  base,
  boxes,
  metresPerUnit,
  levelNames,
  ticked,
  onAligned,
  onTick,
}: {
  url: string;
  name: string;
  /** The texts inside the boxed buildings of the traced sheet. */
  base: SheetText[];
  /** The boxes of the traced sheet, by column node. */
  boxes: { columnId: string; box: [number, number, number, number] }[];
  metresPerUnit: number;
  levelNames: string[];
  ticked: ReadonlySet<string>;
  /** Null while the sheet is not to be placed: it did not line up, or a doubtful position is not yet accepted. */
  onAligned: (sheet: PlacedSheet | null) => void;
  onTick: (levelName: string) => void;
}) {
  const state = useCadDrawing(url);
  const found = useMemo(() => (state.status === "ready" ? alignByTexts(base, state.meta.texts, metresPerUnit) : null), [state, base, metresPerUnit]);
  const [accepted, setAccepted] = useState(false);
  const [ownOutline, setOwnOutline] = useState(true);
  // What each building looks like on this sheet, where its lines close into an outline.
  const outlines = useMemo(() => {
    if (state.status !== "ready" || !found) return {};
    const layers = new Set(state.meta.layers.flatMap((l, i) => (OUTLINE_LAYERS.test(l.name) ? [i] : [])));
    const [dx, dy] = found.shift;
    return Object.fromEntries(
      boxes.flatMap(({ columnId, box }) => {
        const trace = traceBlock(state.batches, layers, [box[0] + dx, box[1] + dy, box[2] + dx, box[3] + dy], metresPerUnit);
        return trace.isBox ? [] : [[columnId, trace.ring]];
      }),
    );
  }, [state, found, boxes, metresPerUnit]);
  useEffect(() => {
    if (state.status === "ready") onAligned(found && (found.clear || accepted) ? { alignment: found, outlines: ownOutline ? outlines : {} } : null);
    // `onAligned` is new on every render; the answer only changes with the drawing and the two ticks.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [found, outlines, accepted, ownOutline, state.status]);
  const status =
    state.status === "failed"
      ? "Could not be read"
      : state.status === "loading"
        ? "Reading"
        : found
          ? `Lined up on ${found.matches} labels${found.clear ? "" : ". Another position fits nearly as well"}`
          : "Could not be lined up. Place it by hand from its page in Design.";
  return (
    <li className="rounded-lg border border-line p-3">
      <p className="truncate font-medium" title={name}>
        {name}
      </p>
      <p className={`text-xs ${found?.clear ? "text-muted" : "text-amber-800"}`} role="status">
        {status}
      </p>
      {found && !found.clear && (
        <label className="mt-1 flex items-start gap-1.5 text-xs">
          <input type="checkbox" className="mt-0.5 size-3.5 accent-brand-600" checked={accepted} onChange={(e) => setAccepted(e.target.checked)} />
          Place it at this position anyway. It is not placed unless this is ticked.
        </label>
      )}
      {Object.keys(outlines).length > 0 && (
        <label className="mt-1 flex items-start gap-1.5 text-xs">
          <input type="checkbox" className="mt-0.5 size-3.5 accent-brand-600" checked={ownOutline} onChange={(e) => setOwnOutline(e.target.checked)} />
          Use the outline this drawing shows for its levels
        </label>
      )}
      {found && (
        <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1" role="group" aria-label={`Levels ${name} shows`}>
          {levelNames.map((n) => (
            <label key={n} className="flex items-center gap-1.5 text-xs">
              <input type="checkbox" className="size-3.5 accent-brand-600" checked={ticked.has(n)} onChange={() => onTick(n)} />
              {n}
            </label>
          ))}
        </div>
      )}
    </li>
  );
}
