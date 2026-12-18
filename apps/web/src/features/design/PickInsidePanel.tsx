import { lazy, Suspense, useMemo, useState } from "react";
import { type MappingRegion, type PlacementView, pointInRing } from "@pmis/shared";
import { useToast } from "@/components/overlay";
import { Button } from "@/components/ui";
import { faceAt, type FaceResult } from "@/features/cad/drawing/faces";
import { useCadDrawing } from "@/features/cad/worker/useCadDrawing";
import { useAddRegion } from "@/features/space/hooks/useSpace";
import { designContentUrl, designDerivedUrl } from "./design-ui";

const CadViewer2D = lazy(() => import("@/features/cad").then((m) => ({ default: m.CadViewer2D })));

/** Layers that are usually walls, openings and structure: the lines a room is closed by. */
const WALL_LIKE = /wall|door|window|col|beam/i;
/** A found room bigger than this is probably more than one room. */
const LARGE_ROOM_M2 = 60;
const GAPS = [
  { m: 0, label: "Closed walls only" },
  { m: 0.6, label: "Close openings up to 0.6 m" },
  { m: 1, label: "Close openings up to 1 m" },
];

/**
 * Picks a room by clicking inside it (plan slice 6b): client plans draw rooms as loose wall lines that never close, so the
 * room is found from the lines around the click (drawing/faces.ts), shown as an outline, named from the text inside, and
 * kept with the plan as a region that can be mapped like any other. Which layers are walls, and how wide an opening is
 * closed, are the person's to set, since every drawing is made differently.
 */
export function PickInsidePanel({ projectId, placement, picked }: { projectId: string; placement: PlacementView; picked: MappingRegion[] }) {
  const toast = useToast();
  const add = useAddRegion(projectId, placement.id);
  const url = designDerivedUrl(projectId, placement.fileId, placement.versionId, "drawing");
  const state = useCadDrawing(url);
  const [walls, setWalls] = useState<Set<number> | null>(null);
  const [gap, setGap] = useState(0.6);
  const [found, setFound] = useState<{ ring: number[]; areaM2: number } | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [label, setLabel] = useState("");

  const meta = state.status === "ready" ? state.meta : null;
  const chosen = useMemo(() => walls ?? new Set((meta?.layers ?? []).flatMap((l, i) => (WALL_LIKE.test(l.name) ? [i] : []))), [walls, meta]);
  const toggle = (i: number) => setWalls(() => { const next = new Set(chosen); if (!next.delete(i)) next.add(i); return next; });

  const pick = ([x, y]: [number, number]) => {
    if (state.status !== "ready") return;
    const res: FaceResult = faceAt(state.batches, chosen, x, y, { unitsPerMetre: 1 / placement.transform.metresPerUnit, gapM: gap });
    if (!res.ok) {
      setFound(null);
      setProblem(res.message);
      return;
    }
    setProblem(null);
    setFound({ ring: res.ring, areaM2: res.areaM2 });
    // The tallest text inside is the room's name.
    const inside = state.meta.texts.filter((t) => pointInRing(t.x, t.y, res.ring)).sort((a, b) => b.h - a.h);
    setLabel(inside[0]?.s.trim().slice(0, 80) ?? "");
  };
  const save = () =>
    found &&
    add.mutate(
      { ring: found.ring, label: label.trim() || null },
      {
        onSuccess: () => {
          toast("ok", "Room added");
          setFound(null);
          setLabel("");
        },
        onError: (e) => toast("error", e.message),
      },
    );

  return (
    <div className="space-y-2 text-sm">
      <div className="flex flex-wrap items-center gap-3">
        <label className="flex items-center gap-2">
          <span className="text-xs text-muted">Openings</span>
          <select aria-label="Openings to close" className="h-7 rounded border border-line bg-white px-1 text-xs" value={gap} onChange={(e) => setGap(Number(e.target.value))}>
            {GAPS.map((g) => (
              <option key={g.m} value={g.m}>
                {g.label}
              </option>
            ))}
          </select>
        </label>
        <details className="text-xs">
          <summary className="cursor-pointer text-muted">Wall layers ({chosen.size})</summary>
          <ul aria-label="Wall layers" className="mt-1 grid max-h-32 grid-cols-2 gap-x-4 overflow-auto">
            {(meta?.layers ?? []).map((l, i) =>
              l.entityCount ? (
                <li key={l.name}>
                  <label className="flex items-center gap-1.5">
                    <input type="checkbox" checked={chosen.has(i)} onChange={() => toggle(i)} className="size-3.5 accent-brand-600" />
                    <span className="truncate">{l.name}</span>
                  </label>
                </li>
              ) : null,
            )}
          </ul>
        </details>
      </div>
      <Suspense fallback={<p className="py-10 text-center text-sm text-muted">Loading the drawing</p>}>
        <CadViewer2D
          drawingUrl={url}
          thumbnailUrl={null}
          downloadUrl={designContentUrl(projectId, placement.fileId, placement.versionId, true)}
          title={`${placement.fileName}, version ${placement.version}`}
          className="h-[36vh]"
          onPick={pick}
          outlines={[...picked.flatMap((p) => (p.ring ? [p.ring] : [])), ...(found ? [found.ring] : [])]}
        />
      </Suspense>
      {problem && (
        <p role="alert" className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
          {problem}
        </p>
      )}
      {found ? (
        <div className="flex flex-wrap items-end gap-2">
          <label className="text-xs">
            <span className="block text-muted">Room found, {found.areaM2} m². Its name</span>
            <input aria-label="Name of the room" className="mt-0.5 h-8 w-56 rounded border border-line px-2 text-sm" value={label} onChange={(e) => setLabel(e.target.value)} />
          </label>
          <Button size="sm" variant="primary" loading={add.isPending} onClick={save}>
            Add this room
          </Button>
          <Button size="sm" onClick={() => setFound(null)}>
            Discard
          </Button>
          {found.areaM2 > LARGE_ROOM_M2 && (
            <p className="basis-full text-xs text-amber-800">
              {found.areaM2} m² is large for a room: this may be the whole flat. Add the layers of fixtures and furniture as walls, or close narrower openings, and click again.
            </p>
          )}
        </div>
      ) : (
        !problem && <p className="text-xs text-muted">Click inside a room. It is found from the wall lines around the click.</p>
      )}
    </div>
  );
}
