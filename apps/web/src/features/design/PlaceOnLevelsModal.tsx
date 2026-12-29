import { type PlacementView, fitPlacement, type PlansResponse, type SpaceModel, toLocal } from "@pmis/shared";
import { lazy, Suspense, useMemo, useState } from "react";
import { DRAWING_UNITS } from "@/lib/units";
import { Modal, useToast } from "@/components/overlay";
import { Button, Field, Input, Select } from "@/components/ui";
import type { CadMarker } from "@/features/cad";
import { usePlacePlan } from "@/features/space/hooks/useSpace";
import { inSentence, useLabels } from "@/lib/labels";
import { designContentUrl, designDerivedUrl } from "./design-ui";
import type { DesignVersion } from "./types";

const CadViewer2D = lazy(() => import("@/features/cad").then((m) => ({ default: m.CadViewer2D })));

/** Units a drawing may be in, in metres per unit. */
interface RefRow {
  name: string;
  x: string;
  y: string;
  east: string;
  north: string;
}
const emptyRef = (name: string): RefRow => ({ name, x: "", y: "", east: "", north: "" });
const num = (v: string) => (v.trim() === "" ? NaN : Number(v));

/**
 * Places a drawing on the levels of a tower (ADR 0039): the tower and its levels, the drawing's unit, an optional clip
 * box and two reference points, each picked on the drawing and named on the tower. A reference point a tower already
 * has keeps its place, so every plan of the tower lines up; a new one says where it is on the building, by a corner of
 * the footprint or by typing east and north in metres.
 */
export function PlaceOnLevelsModal({
  projectId,
  fileId,
  versions,
  latest,
  model,
  plans,
  onClose,
}: {
  projectId: string;
  fileId: string;
  versions: readonly DesignVersion[];
  latest: DesignVersion;
  model: SpaceModel;
  plans: PlansResponse;
  onClose: () => void;
}) {
  const L = useLabels();
  const toast = useToast();
  const place = usePlacePlan(projectId);
  const space = model.space.kind === "stack" ? model.space : null;
  const towers = useMemo(() => (space ? model.nodes.filter((n) => n.nodeType === space.column) : []), [model.nodes, space]);
  const levelsOf = (towerId: string) => {
    if (!space) return [];
    const byId = new Map(model.nodes.map((n) => [n.id, n]));
    const under = (id: string) => {
      for (let n = byId.get(id); n; n = n.parentId ? byId.get(n.parentId) : undefined) if (n.id === towerId) return true;
      return false;
    };
    return model.nodes.filter((n) => n.nodeType === space.level && under(n.id));
  };

  const placedOn = (towerId: string) => plans.placements.find((p) => p.fileId === fileId && p.columnNodeId === towerId);
  const [tower, setTower] = useState(plans.placements.find((p) => p.fileId === fileId)?.columnNodeId ?? towers[0]?.id ?? "");
  const existing = placedOn(tower);
  // A plan already placed is changed on the version it was placed with: its points and clip are in that version's numbers.
  const version = versions.find((v) => v.id === existing?.versionId) ?? latest;
  const levels = useMemo(() => levelsOf(tower), [tower]); // eslint-disable-line react-hooks/exhaustive-deps
  // Null until the person ticks: the levels already placed, else all of them.
  const [ticked, setTicked] = useState<ReadonlySet<string> | null>(null);
  const before = existing?.levelNodeIds ?? null;
  const chosen = levels.filter((l) => (ticked ? ticked.has(l.id) : before ? before.includes(l.id) : true));
  const tick = (id: string) => {
    const next = new Set(chosen.map((l) => l.id));
    if (!next.delete(id)) next.add(id);
    setTicked(next);
  };

  const summary = version.derivation?.summary ?? null;
  const [metres, setMetres] = useState<number>(existing?.transform.metresPerUnit ?? summary?.metresPerUnit ?? 0.001);
  const [clip, setClip] = useState<string[]>(existing?.clip?.map(String) ?? ["", "", "", ""]);
  // A tower that already has points offers their names, so every plan of it uses the same two.
  const nameFor = (towerId: string, i: 0 | 1) => plans.referencePoints.filter((r) => r.columnNodeId === towerId)[i]?.name ?? (i === 0 ? "A1" : "D4");
  const rowsFor = (towerId: string): [RefRow, RefRow] => {
    const row = (i: 0 | 1): RefRow => {
      const r = placedOn(towerId)?.references[i];
      return r ? { ...emptyRef(r.name), x: String(r.drawing[0]), y: String(r.drawing[1]) } : emptyRef(nameFor(towerId, i));
    };
    return [row(0), row(1)];
  };
  const [rows, setRows] = useState<[RefRow, RefRow]>(() => rowsFor(tower));
  /** Each building has its own placement of the file, so the form is filled again from the chosen one. */
  const chooseTower = (towerId: string) => {
    const at = placedOn(towerId);
    setTower(towerId);
    setTicked(null);
    setRows(rowsFor(towerId));
    setClip(at?.clip?.map(String) ?? ["", "", "", ""]);
    if (at) setMetres(at.transform.metresPerUnit);
  };
  const [picking, setPicking] = useState<0 | 1>(0);

  const points = plans.referencePoints.filter((r) => r.columnNodeId === tower);
  const known = (name: string) => points.find((p) => p.name.toLowerCase() === name.trim().toLowerCase());
  const corners = useMemo(() => {
    const ring = model.nodes.find((n) => n.id === tower)?.shape?.footprint?.coordinates[0];
    if (!ring || !model.origin) return [];
    return ring.slice(0, -1).map((c) => toLocal(model.origin!, c));
  }, [model, tower]);

  const update = (i: 0 | 1, patch: Partial<RefRow>) => setRows((r) => (i === 0 ? [{ ...r[0], ...patch }, r[1]] : [r[0], { ...r[1], ...patch }]));
  const markers: CadMarker[] = rows.flatMap((r) => (Number.isFinite(num(r.x)) && Number.isFinite(num(r.y)) ? [{ x: num(r.x), y: num(r.y), label: r.name || "?" }] : []));

  // The same check the server makes, live: the unit is probably wrong when the two points disagree.
  const worldOf = (r: RefRow): [number, number] | null => {
    const k = known(r.name);
    if (k) return [k.east, k.north];
    const e = num(r.east);
    const n = num(r.north);
    return Number.isFinite(e) && Number.isFinite(n) ? [e, n] : null;
  };
  const drawingOf = (r: RefRow): [number, number] | null => (Number.isFinite(num(r.x)) && Number.isFinite(num(r.y)) ? [num(r.x), num(r.y)] : null);
  const fitMessage = useMemo(() => {
    const d = [drawingOf(rows[0]), drawingOf(rows[1])];
    const w = [worldOf(rows[0]), worldOf(rows[1])];
    if (!d[0] || !d[1] || !w[0] || !w[1]) return null;
    const fit = fitPlacement(metres, d[0], d[1], w[0], w[1]);
    if (fit.ok) return null;
    return fit.suggestedMetresPerUnit ? `${fit.message} At ${Number(fit.suggestedMetresPerUnit.toPrecision(6))} m per unit they agree.` : fit.message;
  }, [rows, metres, points]); // eslint-disable-line react-hooks/exhaustive-deps

  const clipBox = clip.every((c) => c.trim() !== "" && Number.isFinite(Number(c))) ? (clip.map(Number) as [number, number, number, number]) : null;
  const complete = tower && chosen.length > 0 && rows.every((r) => r.name.trim() && drawingOf(r) && worldOf(r)) && !fitMessage;

  const save = () =>
    place.mutate(
      {
        fileId,
        versionId: version.id,
        columnNodeId: tower,
        levelNodeIds: chosen.map((l) => l.id),
        metresPerUnit: metres,
        clip: clipBox,
        references: rows.map((r) => ({ name: r.name.trim(), drawing: drawingOf(r)!, ...(known(r.name) ? {} : { world: worldOf(r)! }) })) as never,
      },
      {
        onSuccess: () => {
          toast("ok", "Plan placed");
          onClose();
        },
        onError: (e) => toast("error", e.message),
      },
    );

  if (!space) return null;
  return (
    <Modal
      open
      onClose={onClose}
      size="xl"
      title={`Place on ${inSentence(L(space.level, "many"))}`}
      subtitle={`Pick two points on the drawing and say where they are on the ${inSentence(L(space.column))}. The plan then shows on each chosen ${inSentence(L(space.level))} in the 3D view.`}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" disabled={!complete} loading={place.isPending} onClick={save}>
            Place the plan
          </Button>
        </>
      }
    >
      <div className="grid gap-5 lg:grid-cols-[1fr_22rem]">
        <div>
          <p className="mb-2 text-sm text-muted">
            Click the drawing to set <strong>{rows[picking].name || "the point"}</strong>.{" "}
            <button type="button" className="text-brand-600 hover:underline" onClick={() => setPicking(picking === 0 ? 1 : 0)}>
              Pick {rows[picking === 0 ? 1 : 0].name || "the other point"} instead
            </button>
          </p>
          <Suspense fallback={<p className="py-16 text-center text-sm text-muted">Loading the drawing</p>}>
            <CadViewer2D
              drawingUrl={designDerivedUrl(projectId, fileId, version.id, "drawing")}
              thumbnailUrl={null}
              downloadUrl={designContentUrl(projectId, fileId, version.id, true)}
              title={`${version.fileName}, version ${version.version}`}
              className="h-[46vh]"
              markers={markers}
              onPick={([x, y]) => update(picking, { x: String(Math.round(x * 1000) / 1000), y: String(Math.round(y * 1000) / 1000) })}
            />
          </Suspense>
        </div>
        <div className="space-y-4 text-sm">
          <Field label={L(space.column)}>
            <Select value={tower} onChange={(e) => chooseTower(e.target.value)}>
              {towers.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
            </Select>
          </Field>
          <fieldset>
            <legend className="mb-1 font-medium">{L(space.level, "many")} that show this plan</legend>
            <div className="mb-1 flex gap-3 text-xs">
              <button type="button" className="text-brand-600 hover:underline" onClick={() => setTicked(new Set(levels.map((l) => l.id)))}>
                All
              </button>
              <button type="button" className="text-brand-600 hover:underline" onClick={() => setTicked(new Set())}>
                None
              </button>
              <span className="ml-auto text-muted">{chosen.length} chosen</span>
            </div>
            <div className="grid max-h-44 grid-cols-2 gap-x-3 gap-y-1 overflow-auto rounded-lg border border-line p-2">
              {levels.map((l) => (
                <label key={l.id} className="flex items-center gap-2">
                  <input type="checkbox" className="size-4 accent-brand-600" checked={chosen.some((c) => c.id === l.id)} onChange={() => tick(l.id)} />
                  <span className="truncate">{l.name}</span>
                </label>
              ))}
            </div>
          </fieldset>
          <Field label="Unit of the drawing" hint={summary?.unitName ? `The file says ${summary.unitName}.` : "The file does not say which unit it uses."}>
            <Select value={String(metres)} onChange={(e) => setMetres(Number(e.target.value))}>
              {!DRAWING_UNITS.some((u) => u.metres === metres) && <option value={String(metres)}>{metres} m per unit</option>}
              {DRAWING_UNITS.map((u) => (
                <option key={u.label} value={String(u.metres)}>
                  {u.label}
                </option>
              ))}
            </Select>
          </Field>
          {rows.map((r, i) => {
            const k = known(r.name);
            return (
              <fieldset key={i} className={`space-y-2 rounded-lg border p-3 ${picking === i ? "border-brand-500" : "border-line"}`}>
                <legend className="px-1 text-xs font-semibold">Reference point {i + 1}</legend>
                <Input aria-label={`Name of reference point ${i + 1}`} list="ref-names" value={r.name} onChange={(e) => update(i as 0 | 1, { name: e.target.value })} placeholder="Name, for example A1" />
                <div className="grid grid-cols-2 gap-2">
                  <Input aria-label={`Drawing x of ${r.name}`} inputMode="decimal" value={r.x} onChange={(e) => update(i as 0 | 1, { x: e.target.value })} placeholder="Drawing x" onFocus={() => setPicking(i as 0 | 1)} />
                  <Input aria-label={`Drawing y of ${r.name}`} inputMode="decimal" value={r.y} onChange={(e) => update(i as 0 | 1, { y: e.target.value })} placeholder="Drawing y" onFocus={() => setPicking(i as 0 | 1)} />
                </div>
                {k ? (
                  <p className="text-xs text-muted">
                    Already set on this {inSentence(L(space.column))}: {k.east.toFixed(2)} m east, {k.north.toFixed(2)} m north.
                  </p>
                ) : (
                  <>
                    {corners.length > 0 && (
                      <Select aria-label={`Footprint corner for ${r.name}`} value="" onChange={(e) => { const c = corners[Number(e.target.value)]; if (c) update(i as 0 | 1, { east: c[0].toFixed(3), north: c[1].toFixed(3) }); }}>
                        <option value="">Use a corner of the footprint</option>
                        {corners.map((c, ci) => (
                          <option key={ci} value={ci}>{`Corner ${ci + 1}: ${c[0].toFixed(1)} E, ${c[1].toFixed(1)} N`}</option>
                        ))}
                      </Select>
                    )}
                    <div className="grid grid-cols-2 gap-2">
                      <Input aria-label={`East of ${r.name} in metres`} inputMode="decimal" value={r.east} onChange={(e) => update(i as 0 | 1, { east: e.target.value })} placeholder="East, m" />
                      <Input aria-label={`North of ${r.name} in metres`} inputMode="decimal" value={r.north} onChange={(e) => update(i as 0 | 1, { north: e.target.value })} placeholder="North, m" />
                    </div>
                  </>
                )}
              </fieldset>
            );
          })}
          <datalist id="ref-names">
            {points.map((p) => (
              <option key={p.id} value={p.name} />
            ))}
          </datalist>
          {fitMessage && (
            <p role="alert" className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
              {fitMessage}
            </p>
          )}
          <details>
            <summary className="cursor-pointer text-xs text-muted">Only part of the sheet (clip box, in drawing units)</summary>
            <div className="mt-2 grid grid-cols-2 gap-2">
              {["x min", "y min", "x max", "y max"].map((label, i) => (
                <Input key={label} aria-label={`Clip ${label}`} inputMode="decimal" value={clip[i]} placeholder={label} onChange={(e) => setClip((c) => c.map((v, k) => (k === i ? e.target.value : v)))} />
              ))}
            </div>
          </details>
        </div>
      </div>
    </Modal>
  );
}

export type { PlacementView };
