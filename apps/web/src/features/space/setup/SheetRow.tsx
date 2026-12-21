import { useEffect, useMemo } from "react";
import { useCadDrawing } from "@/features/cad";
import { alignByTexts, type Alignment, type SheetText } from "./align";

/** One other sheet of the set: whether it lines up with the traced one, and the levels it shows. */
export function SheetRow({
  url,
  name,
  base,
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
  metresPerUnit: number;
  levelNames: string[];
  ticked: ReadonlySet<string>;
  onAligned: (a: Alignment | null) => void;
  onTick: (levelName: string) => void;
}) {
  const state = useCadDrawing(url);
  const found = useMemo(() => (state.status === "ready" ? alignByTexts(base, state.meta.texts, metresPerUnit) : null), [state, base, metresPerUnit]);
  useEffect(() => {
    if (state.status === "ready") onAligned(found);
    // `onAligned` is new on every render; the answer only changes with the drawing.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [found, state.status]);
  const status =
    state.status === "failed"
      ? "Could not be read"
      : state.status === "loading"
        ? "Reading"
        : found
          ? `Lined up on ${found.matches} labels${found.clear ? "" : ". Another position fits nearly as well: check it after building"}`
          : "Could not be lined up. Place it by hand from its page in Design.";
  return (
    <li className="rounded-lg border border-line p-3">
      <p className="truncate font-medium" title={name}>
        {name}
      </p>
      <p className={`text-xs ${found?.clear ? "text-muted" : "text-amber-800"}`} role="status">
        {status}
      </p>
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
