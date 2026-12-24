import { type BuildingInput, LEVEL_HEIGHT_DEFAULTS, type SpaceModel, type SpaceNode, type SpacePolygon } from "@pmis/shared";
import { Link } from "@tanstack/react-router";
import { ArrowLeft, ArrowRight, Building2, Lock, MousePointerClick, Move, Pentagon, RotateCcw, Undo2, X } from "lucide-react";
import { type ReactNode, useEffect, useMemo, useReducer, useState } from "react";
import { cornersOf, type DrawEvent, drawIssue, drawKeyEvent, drawnPolygon, drawReducer, type DrawState, EMPTY_DRAWING, ringOf } from "@/components/map/draw-polygon";
import { formatArea, formatLength, lineLength, type Pos, ringArea } from "@/components/map/geo";
import { useToast } from "@/components/overlay";
import { Button, ErrorNote, Select, StatTile } from "@/components/ui";
import { ApiError } from "@/lib/api";
import { cn } from "@/lib/cn";
import { inSentence, useLabels } from "@/lib/labels";
import { useSaveBuilding } from "../hooks/useSpace";
import {
  type BuildingAnswers,
  buildingAnswersFor,
  columnsOf,
  footprintRefused,
  HEIGHT_LIMITS,
  type HeightField,
  heightsOf,
  levelsOf,
  levelStack,
  type StackedLevel,
  toBuildingInput,
} from "./answers";
import { ElevationDiagram, formatElevation } from "./ElevationDiagram";
import { FootprintMap, footprintBounds } from "./FootprintMap";
import { Kbd, NumberField, Stepper } from "./parts";

/** What the live preview is drawn from: the column, the input the answers make (null while one is wrong), the stack. */
export interface BuildingPreview {
  columnNodeId: string;
  input: BuildingInput | null;
  /** The column's levels bottom up as the answers stack them (empty without a ground level). */
  levels: StackedLevel[];
}

export interface BuildingSetupProps {
  projectId: string;
  model: SpaceModel;
  /** The column node to shape; null lets the person pick one. */
  columnNodeId: string | null;
  onDone: (model: SpaceModel) => void;
  onCancel: () => void;
  /** The live 3D preview beside the level questions, redrawn as the answers change. */
  preview?: (p: BuildingPreview) => ReactNode;
}

type Step = "column" | "footprint" | "levels";
type Heights = Pick<BuildingAnswers, HeightField>;

/**
 * The building questions (plan 3d-space-phase-a): pick a column (tower), draw its footprint on the map, then the ground
 * level and level heights, with an elevation drawing and the live preview, and save. Every domain word comes from the
 * pack's `space` config through the labels.
 */
export function BuildingSetup({ projectId, model, columnNodeId, onDone, onCancel, preview }: BuildingSetupProps) {
  const L = useLabels();
  const toast = useToast();
  const space = model.space.kind === "stack" ? model.space : null;
  const column = space ? L(space.column) : "";
  const columns = useMemo(() => columnsOf(model), [model]);
  const editable = columns.filter((c) => !isImported(c));
  const firstColumn = columnNodeId ?? (columns.length === 1 && editable.length === 1 ? editable[0]!.id : null);

  const [columnId, setColumnId] = useState<string | null>(firstColumn);
  const [step, setStep] = useState<Step>(firstColumn ? "footprint" : "column");
  const start = columnId ? buildingAnswersFor(model, columnId) : null;
  const [drawing, dispatch] = useReducer(drawReducer, start?.footprint ? { corners: cornersOf(start.footprint), closed: true } : EMPTY_DRAWING);
  const [groundId, setGroundId] = useState<string | null>(start?.groundLevelNodeId ?? null);
  const [heights, setHeights] = useState<Heights>(start ? heightAnswers(start) : toAnswers(LEVEL_HEIGHT_DEFAULTS));
  const [focus, setFocus] = useState<"ground" | "typical" | "below" | null>(null);
  const save = useSaveBuilding(projectId);

  const pick = (id: string) => {
    const a = buildingAnswersFor(model, id);
    setColumnId(id);
    dispatch({ type: "reset", corners: a.footprint ? cornersOf(a.footprint) : undefined });
    setGroundId(a.groundLevelNodeId);
    setHeights(heightAnswers(a));
    save.reset();
    setStep("footprint");
  };

  const node = columns.find((c) => c.id === columnId) ?? null;
  const levels = useMemo(() => (columnId ? levelsOf(model, columnId) : []), [model, columnId]);
  const footprint = drawnPolygon(drawing) as SpacePolygon | null;
  const answers: BuildingAnswers = { ...heights, footprint, groundLevelNodeId: groundId };
  const checked = space ? toBuildingInput(answers, { level: L(space.level), footprint: L("footprint") }) : null;
  const typed = heightsOf(heights);
  const stack = levelStack(levels, groundId, {
    groundLevelHeightM: typed.groundLevelHeightM ?? LEVEL_HEIGHT_DEFAULTS.groundLevelHeightM,
    typicalLevelHeightM: typed.typicalLevelHeightM ?? LEVEL_HEIGHT_DEFAULTS.typicalLevelHeightM,
    belowGroundLevelHeightM: typed.belowGroundLevelHeightM ?? LEVEL_HEIGHT_DEFAULTS.belowGroundLevelHeightM,
  });
  const area = drawing.corners.length >= 3 ? ringArea(ringOf(drawing.corners)) : 0;

  // The keyboard drives the drawing: Backspace undoes, Enter closes the outline, and once it is closed, continues.
  useEffect(() => {
    if (step !== "footprint") return;
    const onKey = (e: KeyboardEvent) => {
      const ev = drawKeyEvent(e);
      if (!ev) return;
      e.preventDefault();
      if (ev.type === "close" && drawnPolygon(drawing)) setStep("levels");
      else dispatch(ev);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [step, drawing]);

  if (!space) return null;
  const level = L(space.level);
  const levelsWord = L(space.level, "many");

  const submit = () => {
    if (!checked?.ok || !columnId) return;
    // Not `mutate` with callbacks: the saved model can take this screen down first, and those are then never called.
    save.mutateAsync({ nodeId: columnId, input: checked.input }).then(
      (m) => {
        toast("ok", `${node?.name ?? column} is in the model`);
        onDone(m);
      },
      // The form shows the error from `save.error`.
      () => {},
    );
  };
  const error = save.error instanceof ApiError ? save.error : save.error ? new ApiError(0, save.error.message, null) : null;

  const steps = [
    { key: "column", title: column, done: node?.name },
    { key: "footprint", title: L("footprint"), done: footprint ? formatArea(area) : null },
    { key: "levels", title: `${levelsWord}` },
  ];

  return (
    <section className="flex min-h-0 flex-col overflow-hidden rounded-2xl border border-line bg-white shadow-sm" aria-label="Model setup" data-testid="building-setup">
      <header className="flex flex-wrap items-center gap-x-6 gap-y-3 border-b border-line px-5 py-3.5">
        <div className="flex min-w-0 flex-1 items-center gap-3">
          <div className="grid size-9 shrink-0 place-items-center rounded-xl bg-brand-100 text-brand-600">
            <Building2 className="size-5" />
          </div>
          <div className="min-w-0">
            <h2 className="truncate text-[0.9375rem] font-semibold text-ink">Build your model in 1 minute</h2>
            <p className="truncate text-[0.8125rem] text-muted">
              {node ? `${node.name}: outline, ${inSentence(levelsWord)} and heights` : `Pick a ${inSentence(column)}, draw its outline, answer three questions`}
            </p>
          </div>
        </div>
        {/* On a narrow screen the steps take a line of their own under the title; the close button stays top right. */}
        <div className="order-last w-full xl:order-none xl:w-auto">
          <Stepper steps={steps} current={step} onGo={(k) => setStep(k as Step)} />
        </div>
        <button type="button" onClick={onCancel} className="grid size-8 shrink-0 place-items-center rounded-full text-muted hover:bg-slate-100 hover:text-ink" aria-label="Close setup">
          <X className="size-4" />
        </button>
      </header>

      {step === "column" && <ColumnStep model={model} columns={columns} current={columnId} onPick={pick} projectId={projectId} />}

      {step === "footprint" && node && (
        <div className="grid min-h-0 flex-1 lg:grid-cols-[minmax(0,1fr)_20rem]">
          <div className="relative h-[min(60vh,34rem)] min-h-[22rem] border-b border-line lg:h-[clamp(32rem,calc(100vh-17rem),52rem)] lg:border-b-0 lg:border-r">
            <FootprintMap
              drawing={drawing}
              dispatch={dispatch}
              site={model.site}
              others={columns.filter((c) => c.id !== node.id && c.shape?.footprint).map((c) => c.shape!.footprint!)}
              bounds={footprintBounds(start?.footprint ?? null, model.site, model.bounds)}
              siteLabel={L("site")}
              footprintLabel={L("footprint")}
              othersLabel={space ? `Other ${inSentence(L(space.column, "many"))}` : ""}
            />
          </div>
          <FootprintPanel
            name={node.name}
            drawing={drawing}
            area={area}
            siteRing={model.site ? cornersOf(model.site) : null}
            siteLabel={L("site")}
            footprintLabel={L("footprint")}
            onEvent={dispatch}
          />
        </div>
      )}

      {step === "levels" && node && (
        <form
          className="grid min-h-0 flex-1 gap-6 p-5 lg:grid-cols-[minmax(0,22rem)_minmax(0,1fr)]"
          onSubmit={(e) => {
            e.preventDefault();
            submit();
          }}
          noValidate
        >
          <div className="space-y-5">
            {space && levels.some((l) => l.shape?.footprint) && (
              <p className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
                Some {inSentence(L(space.level, "many"))} have their own outline from a drawing. Changing the {inSentence(L("footprint"))} replaces them.
              </p>
            )}
            {!checked?.ok && (checked?.errors.footprint || checked?.errors.groundLevelNodeId) && (
              <ErrorNote compact error={checked.errors.footprint ?? checked.errors.groundLevelNodeId!}>
                {checked.errors.footprint && (
                  <button type="button" className="font-medium underline underline-offset-2" onClick={() => setStep("footprint")}>
                    Back to the outline
                  </button>
                )}
              </ErrorNote>
            )}
            {levels.length === 0 ? (
              <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-[0.8125rem] text-amber-900">
                <p className="font-medium">
                  {node.name} has no {inSentence(levelsWord)} yet.
                </p>
                <p className="mt-1">
                  Add them under{" "}
                  <Link to="/projects/$projectId/locations" params={{ projectId }} className="font-medium text-brand-700 underline underline-offset-2">
                    {L("location", "many")}
                  </Link>
                  , then come back to stack them.
                </p>
              </div>
            ) : (
              <>
                <div>
                  <label htmlFor="setup-ground" className="mb-1.5 block text-sm font-medium text-ink">
                    {level} at ground level
                  </label>
                  <Select id="setup-ground" value={groundId ?? ""} onChange={(e) => setGroundId(e.target.value)} onFocus={() => setFocus("ground")} onBlur={() => setFocus(null)}>
                    {levels.map((l) => (
                      <option key={l.id} value={l.id}>
                        {l.name}
                      </option>
                    ))}
                  </Select>
                  <span className="mt-1 block text-[0.8125rem] text-muted">{belowNote(levels, groundId, levelsWord)}</span>
                </div>
                <NumberField
                  label={`${space.groundLevel} ${inSentence(level)} height`}
                  value={heights.groundLevelHeightM}
                  onChange={(v) => setHeights((h) => ({ ...h, groundLevelHeightM: v }))}
                  unit="m"
                  step={0.05}
                  places={2}
                  min={HEIGHT_LIMITS.min}
                  max={HEIGHT_LIMITS.max}
                  error={!checked?.ok ? checked?.errors.groundLevelHeightM : undefined}
                  hint={`${L("floor")} to ${inSentence(L("floor"))}, usually taller for lobbies and shops`}
                  onFocus={() => setFocus("ground")}
                  onBlur={() => setFocus(null)}
                />
                <NumberField
                  label={`Typical ${inSentence(level)} height`}
                  value={heights.typicalLevelHeightM}
                  onChange={(v) => setHeights((h) => ({ ...h, typicalLevelHeightM: v }))}
                  unit="m"
                  step={0.05}
                  places={2}
                  min={HEIGHT_LIMITS.min}
                  max={HEIGHT_LIMITS.max}
                  error={!checked?.ok ? checked?.errors.typicalLevelHeightM : undefined}
                  hint={`Each ${inSentence(level)} above the ground one`}
                  onFocus={() => setFocus("typical")}
                  onBlur={() => setFocus(null)}
                />
                <NumberField
                  label={`Below-ground ${inSentence(level)} height`}
                  value={heights.belowGroundLevelHeightM}
                  onChange={(v) => setHeights((h) => ({ ...h, belowGroundLevelHeightM: v }))}
                  unit="m"
                  step={0.05}
                  places={2}
                  min={HEIGHT_LIMITS.min}
                  max={HEIGHT_LIMITS.max}
                  error={!checked?.ok ? checked?.errors.belowGroundLevelHeightM : undefined}
                  hint={`Each ${inSentence(level)} below the ground one`}
                  onFocus={() => setFocus("below")}
                  onBlur={() => setFocus(null)}
                />
              </>
            )}
          </div>

          <div className="flex min-w-0 flex-col gap-4">
            <StackFigures stack={stack} area={area} levelsWord={levelsWord} />
            <div className={cn("grid min-h-0 flex-1 gap-4", preview && "xl:grid-cols-[minmax(0,1fr)_17rem]")}>
              {preview && (
                <div className="relative min-h-[20rem] overflow-hidden rounded-xl border border-line bg-canvas" data-testid="building-preview">
                  {preview({ columnNodeId: node.id, input: checked?.ok ? checked.input : null, levels: stack })}
                </div>
              )}
              {stack.length > 0 && (
                <div className="mx-auto w-full max-w-md rounded-xl border border-line bg-white p-3">
                  <ElevationDiagram levels={stack} groundLevelId={groundId} highlight={focus} levelLabel={level} groundWord={space.groundLevel} />
                </div>
              )}
            </div>
          </div>
          {/* Enter in a field saves. */}
          <button type="submit" hidden aria-hidden tabIndex={-1} />
        </form>
      )}

      {step !== "column" && (
        <footer className="space-y-3 border-t border-line bg-canvas/60 px-5 py-3">
          {error && step === "levels" && (
            <ErrorNote compact locked={error.status === 409} error={error.message}>
              {error.status === 409 && (
                <button type="button" className="font-medium underline underline-offset-2" onClick={() => setStep("column")}>
                  Pick another {inSentence(column)}
                </button>
              )}
              {footprintRefused(error.status, error.body) && (
                <button type="button" className="font-medium underline underline-offset-2" onClick={() => setStep("footprint")}>
                  Back to the outline
                </button>
              )}
            </ErrorNote>
          )}
          <div className="flex flex-wrap items-center gap-2">
            <Button size="sm" variant="ghost" onClick={() => setStep(step === "levels" ? "footprint" : "column")} disabled={step === "footprint" && columns.length < 2 && !!columnNodeId}>
              <ArrowLeft className="size-4" /> Back
            </Button>
            <span className="ml-auto hidden text-[0.8125rem] text-muted sm:block">{footerNote(step, drawing, checked?.ok ?? false)}</span>
            {step === "footprint" ? (
              <Button size="sm" variant="primary" disabled={!footprint} onClick={() => setStep("levels")} className="ml-auto sm:ml-0">
                Continue <ArrowRight className="size-4" />
              </Button>
            ) : (
              <Button size="sm" variant="primary" disabled={!checked?.ok} loading={save.isPending} onClick={submit} className="ml-auto sm:ml-0">
                Save and build
              </Button>
            )}
          </div>
        </footer>
      )}
    </section>
  );
}

const toAnswers = (h: typeof LEVEL_HEIGHT_DEFAULTS): Heights => ({
  groundLevelHeightM: String(h.groundLevelHeightM),
  typicalLevelHeightM: String(h.typicalLevelHeightM),
  belowGroundLevelHeightM: String(h.belowGroundLevelHeightM),
});

const heightAnswers = (a: BuildingAnswers): Heights => ({
  groundLevelHeightM: a.groundLevelHeightM,
  typicalLevelHeightM: a.typicalLevelHeightM,
  belowGroundLevelHeightM: a.belowGroundLevelHeightM,
});
const isImported = (n: SpaceNode) => !!n.shape && n.shape.source !== "generated";

function belowNote(levels: SpaceNode[], groundId: string | null, levelsWord: string) {
  const i = levels.findIndex((l) => l.id === groundId);
  if (i <= 0) return `No ${inSentence(levelsWord)} below ground`;
  return `${i} below ground: ${levels
    .slice(0, i)
    .map((l) => l.name)
    .join(", ")}`;
}

function footerNote(step: Step, drawing: DrawState, ok: boolean) {
  if (step === "footprint") {
    const issue = drawIssue(drawing);
    if (issue === "crosses_itself") return "The outline crosses itself";
    if (issue === "open" || issue === "too_few") return drawing.corners.length ? "Close the outline to continue" : "Draw the outline to continue";
    return "Looks good";
  }
  return ok ? "Ready to build" : "Fix the answers marked in red";
}

/** The summary strip of the levels step. */
function StackFigures({ stack, area, levelsWord }: { stack: StackedLevel[]; area: number; levelsWord: string }) {
  const below = stack.filter((l) => l.baseElevationM < 0);
  const top = stack.length ? Math.max(...stack.map((l) => l.baseElevationM + l.heightM)) : 0;
  const bottom = stack.length ? Math.min(0, ...stack.map((l) => l.baseElevationM)) : 0;
  const gfa = area * stack.length;
  return (
    <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
      <StatTile small label={levelsWord} value={stack.length} sub={below.length ? `${below.length} below ground` : "All above ground"} />
      <StatTile small label="Height" value={`${top.toFixed(1)} m`} sub={`Top at ${formatElevation(top)}`} tone="blue" />
      <StatTile small label="Depth" value={`${Math.abs(bottom).toFixed(1)} m`} sub={bottom < 0 ? `Bottom at ${formatElevation(bottom)}` : "No excavation"} tone="peach" />
      <StatTile small label="Built-up area" value={area ? formatArea(gfa).split(" (")[0] : "-"} sub={area ? `${formatArea(area).split(" (")[0]} each` : undefined} tone="mint" />
    </div>
  );
}

/** The side panel of the footprint step: how to draw, live figures, and the drawing actions. */
function FootprintPanel({
  name,
  drawing,
  area,
  siteRing,
  siteLabel,
  footprintLabel,
  onEvent,
}: {
  name: string;
  drawing: DrawState;
  area: number;
  siteRing: Pos[] | null;
  siteLabel: string;
  footprintLabel: string;
  onEvent: (e: DrawEvent) => void;
}) {
  const issue = drawIssue(drawing);
  const perimeter = drawing.corners.length >= 2 ? lineLength(drawing.closed ? ringOf(drawing.corners) : drawing.corners) : 0;
  const tips: [typeof MousePointerClick, ReactNode, boolean][] = [
    [MousePointerClick, "Click each corner of the outline in turn", drawing.corners.length >= 3],
    [Pentagon, "Click the first corner, or double-click, to close it", drawing.closed],
    [Move, "Drag a corner to adjust; drag a midpoint to add one", false],
  ];
  return (
    <aside className="flex flex-col gap-4 p-5" aria-label={footprintLabel}>
      <div>
        <h3 className="text-[0.9375rem] font-semibold text-ink">Outline of {name}</h3>
        <p className="mt-0.5 text-[0.8125rem] text-muted">Trace the outer walls on the map.</p>
      </div>
      <ol className="space-y-2">
        {tips.map(([Icon, text, done], i) => (
          <li key={i} className="flex items-start gap-2.5 text-[0.8125rem]">
            <span className={cn("grid size-6 shrink-0 place-items-center rounded-full", done ? "bg-tile-mint text-ok" : "bg-brand-50 text-brand-600")}>
              <Icon className="size-3.5" />
            </span>
            <span className={cn("pt-0.5", done ? "text-muted" : "text-slate-700")}>{text}</span>
          </li>
        ))}
      </ol>
      <div className="grid grid-cols-2 gap-2" aria-live="polite">
        <StatTile small label="Area" value={area ? formatArea(area).split(" (")[0] : "-"} sub={drawing.closed ? "Closed outline" : drawing.corners.length >= 3 ? "If closed now" : undefined} />
        <StatTile small label="Perimeter" value={perimeter ? formatLength(perimeter) : "-"} sub={`${drawing.corners.length} corner${drawing.corners.length === 1 ? "" : "s"}`} tone="blue" />
      </div>
      {issue === "crosses_itself" && (
        <p className="rounded-lg bg-red-50 px-3 py-2 text-[0.8125rem] text-bad" role="alert">
          The outline crosses itself. Drag a corner to untangle it, or undo.
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <Button size="sm" onClick={() => onEvent({ type: "undo" })} disabled={!drawing.corners.length}>
          <Undo2 className="size-4" /> Undo
        </Button>
        <Button size="sm" variant="ghost" onClick={() => onEvent({ type: "reset" })} disabled={!drawing.corners.length}>
          <RotateCcw className="size-4" /> Start again
        </Button>
      </div>
      {siteRing && siteRing.length >= 3 && (
        <button
          type="button"
          onClick={() => onEvent({ type: "reset", corners: siteRing })}
          className="flex items-center gap-2.5 rounded-xl border border-dashed border-line px-3 py-2.5 text-left text-[0.8125rem] text-slate-700 transition-colors hover:border-brand-200 hover:bg-brand-50"
        >
          <Pentagon className="size-4 shrink-0 text-brand-600" />
          <span>
            <span className="block font-medium text-ink">Start from the {inSentence(siteLabel)} boundary</span>
            <span className="text-muted">Then drag its corners in to the walls</span>
          </span>
        </button>
      )}
      <p className="mt-auto flex flex-wrap items-center gap-x-3 gap-y-1 text-[0.75rem] text-muted">
        <span>
          <Kbd>Backspace</Kbd> undo
        </span>
        <span>
          <Kbd>Enter</Kbd> close, then continue
        </span>
      </p>
    </aside>
  );
}

/** A column (tower) to pick: its outline thumbnail, where it sits, its levels and whether it is shaped. */
function ColumnStep({ model, columns, current, onPick, projectId }: { model: SpaceModel; columns: SpaceNode[]; current: string | null; onPick: (id: string) => void; projectId: string }) {
  const L = useLabels();
  const space = model.space.kind === "stack" ? model.space : null;
  if (!space) return null;
  const column = L(space.column);
  const levelsWord = L(space.level, "many");
  if (!columns.length) {
    return (
      <div className="flex flex-col items-center px-6 py-14 text-center">
        <div className="mb-4 grid size-14 place-items-center rounded-full bg-brand-100 text-brand-600">
          <Building2 className="size-6" />
        </div>
        <p className="text-lg font-semibold text-ink">No {inSentence(L(space.column, "many"))} yet</p>
        <p className="mt-1 max-w-md text-[0.9375rem] text-muted">
          The model stacks each {inSentence(column)}&apos;s {inSentence(levelsWord)}. Add a {inSentence(column)} and its {inSentence(levelsWord)} first.
        </p>
        <Link to="/projects/$projectId/locations" params={{ projectId }} className="mt-5 inline-flex h-9 items-center rounded-lg bg-brand-600 px-4 text-[0.8125rem] font-medium text-white hover:bg-brand-700">
          Go to {L("location", "many")}
        </Link>
      </div>
    );
  }
  const parentName = (n: SpaceNode) => model.nodes.find((p) => p.id === n.parentId)?.name ?? null;
  return (
    <div className="p-5">
      <h3 className="text-[0.9375rem] font-semibold text-ink">Which {inSentence(column)}?</h3>
      <p className="mt-0.5 text-[0.8125rem] text-muted">Shape one at a time. A shaped one can be shaped again.</p>
      <ul className="mt-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-3" role="list">
        {columns.map((c) => {
          const locked = isImported(c);
          const levels = levelsOf(model, c.id);
          const shaped = c.shape?.source === "generated" && !!c.shape.footprint;
          return (
            <li key={c.id}>
              <button
                type="button"
                disabled={locked}
                onClick={() => onPick(c.id)}
                aria-pressed={current === c.id}
                className={cn(
                  "group flex w-full items-center gap-3.5 rounded-xl border bg-white p-3 text-left transition-all focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500",
                  current === c.id ? "border-brand-500 ring-3 ring-brand-100" : "border-line hover:-translate-y-px hover:border-brand-200 hover:shadow-md",
                  locked && "opacity-70 hover:translate-y-0 hover:shadow-none",
                )}
              >
                <Outline polygon={c.shape?.footprint ?? null} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-semibold text-ink">{c.name}</span>
                  <span className="block truncate text-[0.8125rem] text-muted">
                    {[parentName(c), `${levels.length} ${inSentence(levels.length === 1 ? L(space.level) : levelsWord)}`].filter(Boolean).join(" · ")}
                  </span>
                  <span className="mt-1.5 flex items-center gap-1.5 text-[0.75rem] font-medium">
                    {locked ? (
                      <span className="inline-flex items-center gap-1 rounded-full bg-slate-100 px-2 py-0.5 text-slate-600">
                        <Lock className="size-3" /> From a {c.shape!.source.toUpperCase()} file
                      </span>
                    ) : shaped ? (
                      <span className="rounded-full bg-tile-mint px-2 py-0.5 text-ok">Shaped</span>
                    ) : (
                      <span className="rounded-full bg-brand-50 px-2 py-0.5 text-brand-700">Not shaped yet</span>
                    )}
                  </span>
                </span>
                {!locked && <ArrowRight className="size-4 shrink-0 text-slate-300 transition-colors group-hover:text-brand-600" />}
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/** A footprint as a small drawing, north up, or an empty dashed square. */
function Outline({ polygon }: { polygon: SpacePolygon | null }) {
  const size = 48;
  if (!polygon) {
    return (
      <span className="grid size-12 shrink-0 place-items-center rounded-lg border border-dashed border-brand-200 bg-brand-50/50 text-brand-500">
        <Pentagon className="size-5" />
      </span>
    );
  }
  const ring = polygon.coordinates[0]!;
  const k = Math.cos((ring[0]![1] * Math.PI) / 180);
  const xs = ring.map((p) => p[0] * k);
  const ys = ring.map((p) => p[1]);
  const w = Math.max(...xs) - Math.min(...xs) || 1;
  const h = Math.max(...ys) - Math.min(...ys) || 1;
  const s = (size - 12) / Math.max(w, h);
  const ox = (size - w * s) / 2;
  const oy = (size - h * s) / 2;
  const d = ring.map((p, i) => `${i ? "L" : "M"}${(ox + (p[0] * k - Math.min(...xs)) * s).toFixed(1)},${(oy + (Math.max(...ys) - p[1]) * s).toFixed(1)}`).join("") + "Z";
  return (
    <svg viewBox={`0 0 ${size} ${size}`} className="size-12 shrink-0 rounded-lg bg-tile-lavender" aria-hidden>
      <path d={d} fill="#cdc9fb" stroke="#5b50e8" strokeWidth="1.5" strokeLinejoin="round" />
    </svg>
  );
}
