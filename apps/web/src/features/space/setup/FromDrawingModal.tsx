import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { drawingToLonLat, type FromDrawingInput, type FromDrawingResponse, LEVEL_HEIGHT_DEFAULTS, type SpaceModel, type SpacePolygon } from "@pmis/shared";
import { lazy, Suspense, useEffect, useMemo, useRef, useState } from "react";
import { DRAWING_UNITS } from "@/lib/units";
import { Modal, useToast } from "@/components/overlay";
import { Button, ErrorNote, Field, Input, Select } from "@/components/ui";
import { useCadDrawing } from "@/features/cad";
import { designContentUrl, designDerivedUrl } from "@/features/design/design-ui";
import type { DesignOverview } from "@/features/design/types";
import { api } from "@/lib/api";
import { inSentence, useLabels } from "@/lib/labels";
import { planKeys, spaceKeys } from "../hooks/useSpace";
import { AddColumn } from "./AddColumn";
import type { SheetText } from "./align";
import { buildingAnswersFor, columnsOf, levelsOf } from "./answers";
import { boxOf, boxTrace, outlineLayerSet, traceBlock, type Trace } from "./from-drawing";
import { boxProblems, proposeBoxes } from "./propose-boxes";
import { proposeLevels } from "./sheet-levels";
import { SheetRow, type PlacedSheet } from "./SheetRow";
import { SiteMap } from "./SiteMap";

const CadViewer2D = lazy(() => import("@/features/cad").then((m) => ({ default: m.CadViewer2D })));

interface Block {
  box: [number, number, number, number];
  trace: Trace;
  groundId: string;
  /** The drawing's texts inside the box, which the other sheets are lined up by. */
  texts: SheetText[];
}

/**
 * Builds the model from a drawing (docs/plans/drawing-driven-3d.md, phase 1): pick the sheet that shows every building,
 * click two corners round each, check the traced outlines, then put the whole site on the map once.
 */
export function FromDrawingModal({ projectId, model, initialFileId, onClose, onBuilt }: { projectId: string; model: SpaceModel; initialFileId?: string; onClose: () => void; onBuilt: () => void }) {
  const L = useLabels();
  const toast = useToast();
  const qc = useQueryClient();
  const space = model.space.kind === "stack" ? model.space : null;
  const columns = useMemo(() => columnsOf(model).filter((c) => levelsOf(model, c.id).length > 0), [model]);
  const overview = useQuery({ queryKey: ["design", projectId, "from-drawing"], queryFn: () => api.get<DesignOverview>(`/projects/${projectId}/design`) });
  const sheets = (overview.data?.files ?? []).filter((f) => /[.](dwg|dxf)$/i.test(f.latest.fileName) && f.latest.derivation?.status === "ready");

  const [fileId, setFileId] = useState(initialFileId ?? "");
  const file = sheets.find((f) => f.id === fileId) ?? null;
  const [unit, setUnit] = useState<number | null>(null);
  const metres = unit ?? file?.latest.derivation?.summary?.metresPerUnit ?? 0.001;
  const [blocks, setBlocks] = useState<Record<string, Block>>({});
  const [active, setActive] = useState<string | null>(null);
  const [corner, setCorner] = useState<[number, number] | null>(null);
  const [step, setStep] = useState<"boxes" | "sheets" | "map">("boxes");
  const [anchor, setAnchor] = useState<{ lon: number; lat: number } | null>(model.origin);
  const [turn, setTurn] = useState("0");
  const [heights, setHeights] = useState({
    groundLevelHeightM: String(LEVEL_HEIGHT_DEFAULTS.groundLevelHeightM),
    typicalLevelHeightM: String(LEVEL_HEIGHT_DEFAULTS.typicalLevelHeightM),
    belowGroundLevelHeightM: String(LEVEL_HEIGHT_DEFAULTS.belowGroundLevelHeightM),
  });

  // Per sheet: where it lines up, and the level names it shows. Levels are named alike from building to building.
  const [aligned, setAligned] = useState<Record<string, PlacedSheet | null>>({});
  const [shown, setShown] = useState<Record<string, ReadonlySet<string>>>({});
  const [accepted, setAccepted] = useState<Record<string, string | undefined>>({});
  const [plainOutline, setPlainOutline] = useState<Record<string, boolean>>({});
  const [read, setRead] = useState<Record<string, boolean>>({});
  const url = file ? designDerivedUrl(projectId, file.id, file.latest.id, "drawing") : null;
  const chosen = Object.entries(blocks);
  const rotationDeg = Number.isFinite(Number(turn)) ? Number(turn) : 0;
  // The site turns round the middle of all the boxes.
  const pivot = useMemo<[number, number]>(() => {
    const all = Object.values(blocks);
    if (!all.length) return [0, 0];
    return [
      (Math.min(...all.map((b) => b.box[0])) + Math.max(...all.map((b) => b.box[2]))) / 2,
      (Math.min(...all.map((b) => b.box[1])) + Math.max(...all.map((b) => b.box[3]))) / 2,
    ];
  }, [blocks]);
  const outlines: SpacePolygon[] = anchor
    ? Object.values(blocks).map((b) => {
        const ring = b.trace.ring.map((p) => drawingToLonLat({ pivot, anchor, rotationDeg, metresPerUnit: metres }, p));
        return { type: "Polygon", coordinates: [[...ring, ring[0]!]] };
      })
    : [];

  const place = (columnId: string, box: Block["box"], trace: Trace, texts: SheetText[]) =>
    setBlocks((b) => ({ ...b, [columnId]: { box, trace, texts, groundId: b[columnId]?.groundId ?? buildingAnswersFor(model, columnId).groundLevelNodeId ?? levelsOf(model, columnId)[0]!.id } }));

  const levelNames = [...new Set(chosen.flatMap(([id]) => levelsOf(model, id).map((l) => l.name)))];
  const base = useMemo(() => Object.values(blocks).flatMap((b) => b.texts), [blocks]);
  const boxes = useMemo(() => Object.entries(blocks).map(([columnId, b]) => ({ columnId, name: columns.find((c) => c.id === columnId)?.name ?? "", box: b.box, areaM2: b.trace.areaM2 })), [blocks, columns]);
  const proposed = (name: string) => new Set(proposeLevels(name, levelNames.map((n) => ({ id: n, name: n }))));
  const ticksOf = (id: string, name: string) => shown[id] ?? proposed(name);
  const tick = (id: string, name: string, level: string) => {
    const next = new Set(ticksOf(id, name));
    if (!next.delete(level)) next.add(level);
    setShown((all) => ({ ...all, [id]: next }));
  };
  const idsNamed = (columnId: string, names: ReadonlySet<string>) => levelsOf(model, columnId).filter((l) => names.has(l.name)).map((l) => l.id);

  const build = useMutation({
    mutationFn: (input: FromDrawingInput) => api.put<FromDrawingResponse>(`/projects/${projectId}/space/plans/from-drawing`, input),
    onSuccess: (r) => {
      qc.setQueryData(spaceKeys.model(projectId), r.model);
      void qc.invalidateQueries({ queryKey: planKeys.all(projectId) });
      void qc.invalidateQueries({ queryKey: spaceKeys.timeline(projectId) });
      const again = r.removed.length ? ` Place these again: ${r.removed.map((x) => `${x.fileName} on ${x.columnName}`).join(", ")}.` : "";
      const cleared = r.roomsCleared.length ? ` Mapped room shapes were removed on ${r.roomsCleared.join(", ")}: map those plans again.` : "";
      const outlines = r.outlinesRemoved.length ? ` Outlines of single ${inSentence(L(space!.level, "many"))} were replaced by the building's outline on ${r.outlinesRemoved.join(", ")}. To get them back, build again with their drawings and outlines ticked.` : "";
      toast("ok", again || cleared || outlines ? `Model built.${again}${cleared}${outlines}` : "Model built from the drawing");
      onBuilt();
    },
  });
  const heightsOk = Object.values(heights).every((h) => Number(h) >= 2 && Number(h) <= 10);
  const complete = !!file && chosen.length > 0 && !!anchor && heightsOk;
  const submit = () => {
    if (!complete) return;
    build.mutate({
      fileId: file.id,
      versionId: file.latest.id,
      metresPerUnit: metres,
      pivot,
      anchor,
      rotationDeg,
      groundLevelHeightM: Number(heights.groundLevelHeightM),
      typicalLevelHeightM: Number(heights.typicalLevelHeightM),
      belowGroundLevelHeightM: Number(heights.belowGroundLevelHeightM),
      blocks: chosen.map(([columnNodeId, b]) => {
        const own = idsNamed(columnNodeId, ticksOf(file.id, file.name));
        return { columnNodeId, groundLevelNodeId: b.groundId, box: b.box, ring: b.trace.ring, ...(own.length ? { levelNodeIds: own } : {}) };
      }),
      sheets: sheets.flatMap((f) => {
        const a = aligned[f.id];
        if (f.id === file.id || !a) return [];
        const levels = chosen
          .map(([columnNodeId]) => ({ columnNodeId, levelNodeIds: idsNamed(columnNodeId, ticksOf(f.id, f.name)), ...(a.outlines[columnNodeId] ? { ring: a.outlines[columnNodeId] } : {}) }))
          .filter((l) => l.levelNodeIds.length);
        return levels.length ? [{ fileId: f.id, versionId: f.latest.id, shift: a.alignment.shift, levels }] : [];
      }),
    });
  };

  // Which drawing and unit were already proposed for, so a building left out stays out.
  const proposedFor = useRef("");
  const problems = boxProblems(blocks, columns);

  if (!space) return null;
  const column = inSentence(L(space.column));
  const replaced = columns.filter((c) => blocks[c.id] && c.shape?.footprint);

  return (
    <Modal
      open
      onClose={onClose}
      size="xl"
      title="Build the model from a drawing"
      subtitle={`Pick the sheet that shows every ${column}, box each one, then put the site on the map once. Nothing is traced by hand.`}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          {step === "boxes" ? (
            <Button variant="primary" disabled={!chosen.length} onClick={() => setStep("sheets")}>
              Next: the other sheets
            </Button>
          ) : step === "sheets" ? (
            <>
              <Button onClick={() => setStep("boxes")}>Back</Button>
              <Button variant="primary" loading={sheets.some((f) => f.id !== file?.id && !read[f.id])} onClick={() => setStep("map")}>
                Place on the map
              </Button>
            </>
          ) : (
            <>
              <Button onClick={() => setStep("sheets")}>Back</Button>
              <Button variant="primary" disabled={!complete} loading={build.isPending} onClick={submit}>
                Build the model
              </Button>
            </>
          )}
        </>
      }
    >
      {step === "sheets" && file && (
        <div className="space-y-3 text-sm">
          <p className="text-muted">Tick the {inSentence(L(space.level, "many"))} each drawing shows. The ticks are proposed from the file names.</p>
          <fieldset className="rounded-lg border border-line p-3">
            <legend className="px-1 font-medium">{file.name}</legend>
            <div className="flex flex-wrap gap-x-3 gap-y-1">
              {levelNames.map((n) => (
                <label key={n} className="flex items-center gap-1.5 text-xs">
                  <input type="checkbox" className="size-3.5 accent-brand-600" checked={ticksOf(file.id, file.name).has(n)} onChange={() => tick(file.id, file.name, n)} />
                  {n}
                </label>
              ))}
            </div>
          </fieldset>
          <ul className="space-y-2">
            {sheets
              .filter((f) => f.id !== file.id)
              .map((f) => (
                <SheetRow
                  key={f.id}
                  url={designDerivedUrl(projectId, f.id, f.latest.id, "drawing")}
                  name={f.name}
                  base={base}
                  boxes={boxes}
                  layerWords={space.outlineLayers}
                  accepted={accepted[f.id]}
                  ownOutline={!plainOutline[f.id]}
                  onAccept={(shift) => setAccepted((all) => ({ ...all, [f.id]: shift }))}
                  onOwnOutline={(use) => setPlainOutline((all) => ({ ...all, [f.id]: !use }))}
                  onRead={(done) => setRead((all) => (all[f.id] === done ? all : { ...all, [f.id]: done }))}
                  metresPerUnit={metres}
                  levelNames={levelNames}
                  ticked={ticksOf(f.id, f.name)}
                  onAligned={(a) => setAligned((all) => ({ ...all, [f.id]: a }))}
                  onTick={(n) => tick(f.id, f.name, n)}
                />
              ))}
          </ul>
          {sheets.length < 2 && <p className="text-muted">There is no other drawing yet. Upload the rest in {L("design")} to place them here.</p>}
        </div>
      )}
      <div className={step === "sheets" ? "hidden" : "grid gap-5 lg:grid-cols-[1fr_20rem]"}>
        <div className="min-w-0">
          {!file ? (
            <p className="rounded-lg border border-dashed border-line py-16 text-center text-sm text-muted">
              {overview.isLoading ? "Loading the drawings" : sheets.length ? "Pick a drawing on the right." : `Upload a DWG or DXF drawing in ${L("design")} first, and wait until it is shown there.`}
            </p>
          ) : step !== "map" ? (
            <>
              <p className="mb-2 text-sm text-muted" role="status">
                {!active ? `Pick a ${column} on the right, then click two opposite corners round it.` : corner ? "Now click the opposite corner." : "Click one corner of a box round it. Scroll to zoom first."}
              </p>
              <Sheet
                onLoaded={(propose) => {
                  const key = `${url} ${metres}`;
                  if (proposedFor.current === key) return;
                  proposedFor.current = key;
                  for (const p of propose(columns)) if (!blocks[p.id]) place(p.id, p.box, p.trace, p.texts);
                }}
                key={url}
                layerWords={space.outlineLayers}
                url={url!}
                downloadUrl={designContentUrl(projectId, file.id, file.latest.id, true)}
                title={file.name}
                metres={metres}
                corner={corner}
                outlines={chosen.map(([, b]) => b.trace.ring.flat())}
                onPick={(p, trace) => {
                  if (!active) return;
                  if (!corner) return setCorner(p);
                  setCorner(null);
                  const box = boxOf(corner, p);
                  if (box[2] - box[0] <= 0 || box[3] - box[1] <= 0) return;
                  const found = trace(box);
                  if (!found) return;
                  place(active, box, found.trace, found.texts);
                  setActive(null);
                }}
              />
            </>
          ) : (
            <>
              <p className="mb-2 text-sm text-muted">Click the map where the middle of the site is. Turn it until it matches the ground.</p>
              <div className="h-[52vh] overflow-hidden rounded-lg border border-line">
                <SiteMap outlines={outlines} bounds={model.bounds} onMove={setAnchor} />
              </div>
            </>
          )}
        </div>
        <div className="space-y-4 text-sm">
          {step !== "map" ? (
            <>
              <Field label="Drawing">
                <Select aria-label="Drawing" value={fileId} onChange={(e) => { setFileId(e.target.value); setBlocks({}); setCorner(null); setUnit(null); setShown({}); setAligned({}); setAccepted({}); setPlainOutline({}); setRead({}); }}>
                  <option value="">Pick a drawing</option>
                  {sheets.map((f) => (
                    <option key={f.id} value={f.id}>
                      {f.name}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label="Unit of the drawing" hint={file?.latest.derivation?.summary?.unitName ? `The file says ${file.latest.derivation.summary.unitName}.` : "The file does not say which unit it uses."}>
                <Select value={String(metres)} onChange={(e) => { setUnit(Number(e.target.value)); setBlocks({}); }}>
                  {DRAWING_UNITS.map((u) => (
                    <option key={u.label} value={String(u.metres)}>
                      {u.label}
                    </option>
                  ))}
                </Select>
              </Field>
              {chosen.length > 0 && <p className="text-xs text-muted">Check every box. Boxes are proposed where the drawing names a {column}.</p>}
              <ul className="space-y-2" aria-label={L(space.column, "many")}>
                {columns.map((c) => {
                  const b = blocks[c.id];
                  return (
                    <li key={c.id} className={`rounded-lg border p-2 ${active === c.id ? "border-brand-500" : "border-line"}`}>
                      <div className="flex items-center gap-2">
                        <span className="min-w-0 flex-1 truncate font-medium">{c.name}</span>
                        <Button size="sm" disabled={!file} aria-pressed={active === c.id} onClick={() => { setActive(c.id); setCorner(null); }}>
                          {b ? "Box again" : "Box it"}
                        </Button>
                      </div>
                      {b && (
                        <p className="mt-1 flex flex-wrap items-center gap-x-2 text-xs text-muted">
                          {b.trace.isBox ? "Box" : "Traced"} {b.trace.areaM2.toLocaleString()} m²
                          {!b.trace.isBox && (
                            <button type="button" className="text-brand-600 hover:underline" onClick={() => place(c.id, b.box, boxTrace(b.box, metres), b.texts)}>
                              Flatten to a rectangle
                            </button>
                          )}
                          <button type="button" className="hover:text-bad hover:underline" onClick={() => setBlocks(({ [c.id]: _gone, ...rest }) => rest)}>
                            Leave out
                          </button>
                        </p>
                      )}
                      {problems[c.id] && (
                        <p role="alert" className="mt-1 rounded border border-amber-200 bg-amber-50 px-2 py-1 text-xs text-amber-800">
                          {problems[c.id]!.holds.length > 0 && `This box also has ${problems[c.id]!.holds.join(", ")} written in it. `}
                          {problems[c.id]!.overlaps.length > 0 && `It covers much the same ground as ${problems[c.id]!.overlaps.join(", ")}. `}
                          Box only this {column}.
                        </p>
                      )}
                    </li>
                  );
                })}
              </ul>
              <AddColumn projectId={projectId} model={model} />
              {columns.length === 0 && <p className="text-xs text-muted">There is no {column} with {inSentence(L(space.level, "many"))} yet. Add one here or in {L("location", "many")}.</p>}
            </>
          ) : (
            <>
              <Field label="Turn the site, degrees" hint="Anticlockwise. 0 means the top of the sheet is north.">
                <Input aria-label="Turn the site" type="number" step={5} value={turn} onChange={(e) => setTurn(e.target.value)} />
              </Field>
              {(
                [
                  ["groundLevelHeightM", `${space.groundLevel} ${inSentence(L(space.level))} height, m`],
                  ["typicalLevelHeightM", `Typical ${inSentence(L(space.level))} height, m`],
                  ["belowGroundLevelHeightM", `Below-ground ${inSentence(L(space.level))} height, m`],
                ] as const
              ).map(([key, label]) => (
                <Field key={key} label={label}>
                  <Input aria-label={label} inputMode="decimal" value={heights[key]} onChange={(e) => setHeights((h) => ({ ...h, [key]: e.target.value }))} />
                </Field>
              ))}
              {chosen.map(([id, b]) => (
                <Field key={id} label={`${columns.find((c) => c.id === id)?.name}: ${inSentence(L(space.level))} at ground`}>
                  <Select value={b.groundId} onChange={(e) => setBlocks((all) => ({ ...all, [id]: { ...b, groundId: e.target.value } }))}>
                    {levelsOf(model, id).map((l) => (
                      <option key={l.id} value={l.id}>
                        {l.name}
                      </option>
                    ))}
                  </Select>
                </Field>
              ))}
              {!anchor && <p className="text-xs text-amber-800">Click the map to say where the site is.</p>}
              {replaced.length > 0 && (
                <p className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
                  This replaces the outline of {replaced.map((c) => c.name).join(", ")}. Progress is kept. Plans placed there by other points may need placing again.
                </p>
              )}
              {build.error && <ErrorNote compact error={build.error.message} />}
            </>
          )}
        </div>
      </div>
    </Modal>
  );
}

/** The drawing to box buildings on. It holds the decoded drawing (the same load the viewer draws), so a box can be traced. */
function Sheet({
  url,
  layerWords,
  downloadUrl,
  title,
  metres,
  corner,
  outlines,
  onPick,
  onLoaded,
}: {
  url: string;
  layerWords: readonly string[];
  downloadUrl: string;
  title: string;
  metres: number;
  corner: [number, number] | null;
  outlines: number[][];
  onPick: (p: [number, number], trace: (box: Block["box"]) => { trace: Trace; texts: SheetText[] } | null) => void;
  onLoaded: (propose: (names: readonly { id: string; name: string }[]) => { id: string; box: Block["box"]; trace: Trace; texts: SheetText[] }[]) => void;
}) {
  const state = useCadDrawing(url);
  const trace = (box: Block["box"]) => {
    if (state.status !== "ready") return null;
    const layers = outlineLayerSet(state.meta.layers, layerWords);
    const texts = state.meta.texts.filter((t) => t.x >= box[0] && t.x <= box[2] && t.y >= box[1] && t.y <= box[3]).map(({ s, x, y }) => ({ s, x, y }));
    return { trace: traceBlock(state.batches, layers, box, metres), texts };
  };
  useEffect(() => {
    if (state.status !== "ready") return;
    const layers = outlineLayerSet(state.meta.layers, layerWords);
    onLoaded((names) => Object.entries(proposeBoxes(state.batches, layers, state.meta.texts, names, metres)).flatMap(([id, box]) => {
      const traced = trace(box);
      return traced ? [{ id, box, ...traced }] : [];
    }));
    // Once per drawing and unit; the callbacks are new on every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state.status, metres]);
  return (
    <Suspense fallback={<p className="py-16 text-center text-sm text-muted">Loading the drawing</p>}>
      <CadViewer2D
        drawingUrl={url}
        thumbnailUrl={null}
        downloadUrl={downloadUrl}
        title={title}
        className="h-[52vh]"
        onPick={(p) => onPick(p, trace)}
        markers={corner ? [{ x: corner[0], y: corner[1], label: "1" }] : []}
        outlines={outlines}
      />
    </Suspense>
  );
}
