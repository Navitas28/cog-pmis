import { type CrossSectionInput, getPack, type SpaceModel } from "@pmis/shared";
import { Link } from "@tanstack/react-router";
import { MapPinned, RotateCcw, Route, X } from "lucide-react";
import { type ReactNode, useMemo, useState } from "react";
import { formatLength } from "@/components/map/geo";
import { useToast } from "@/components/overlay";
import { Button, ErrorNote, Segmented, StatTile } from "@/components/ui";
import { ApiError } from "@/lib/api";
import { cn } from "@/lib/cn";
import { inSentence, useLabels } from "@/lib/labels";
import { useSaveCrossSection } from "../hooks/useSpace";
import {
  CROSS_SECTION_DEFAULTS,
  type CrossSectionAnswers,
  crossSectionAnswersFor,
  parseDecimal,
  sectionTotals,
  THICKNESS_LIMITS_MM,
  toCrossSectionInput,
  WIDTH_LIMITS,
  type WidthField,
} from "./answers";
import { NumberField } from "./parts";
import { layerColor, SectionDrawing } from "./SectionDrawing";

export interface RoadSetupProps {
  projectId: string;
  model: SpaceModel;
  onDone: (model: SpaceModel) => void;
  onCancel: () => void;
  /** The live 3D preview beside the section, redrawn as the answers change; null input while an answer is wrong. */
  preview?: (input: CrossSectionInput | null) => ReactNode;
}

type Scale = "true" | "exaggerated";

/**
 * The road's cross-section (plan 3d-space-phase-a): carriageway width per side, median and shoulder widths, and the
 * pack's layers bottom up with their thicknesses (pack defaults), drawn to scale as they are typed. One template for
 * the whole alignment in Phase A.
 */
export function RoadSetup({ projectId, model, onDone, onCancel, preview }: RoadSetupProps) {
  const L = useLabels();
  const toast = useToast();
  const pack = getPack(model.vertical);
  const initial = useMemo(() => crossSectionAnswersFor(model, pack), [model, pack]);
  const [answers, setAnswers] = useState<CrossSectionAnswers>(initial);
  const [scale, setScale] = useState<Scale>("exaggerated");
  const [hot, setHot] = useState<string | null>(null);
  const save = useSaveCrossSection(projectId);

  const checked = toCrossSectionInput(answers);
  const errors = checked.ok ? {} : checked.errors;
  const defaults = useMemo(() => crossSectionAnswersFor({ ...model, crossSection: null }, pack), [model, pack]);

  // The drawing reads each answer within its limits, so a half-typed or wrong number never throws it out of shape.
  const num = (t: string, fallback: number, max: number) => {
    const n = parseDecimal(t);
    return Number.isFinite(n) && n >= 0 ? Math.min(n, max) : fallback;
  };
  const colorOf = (layer: string) => layerColor(answers.layers.findIndex((l) => l.layer === layer), answers.layers.length);
  const drawn = {
    carriagewayM: Math.max(0.1, num(answers.carriagewayWidthM, CROSS_SECTION_DEFAULTS.carriagewayWidthM, WIDTH_LIMITS.carriagewayWidthM.max)),
    medianM: num(answers.medianWidthM, 0, WIDTH_LIMITS.medianWidthM.max),
    shoulderM: num(answers.shoulderWidthM, 0, WIDTH_LIMITS.shoulderWidthM.max),
    layers: answers.layers
      .filter((l) => l.included)
      .map((l) => ({ key: l.layer, label: L(l.layer), thicknessM: Math.max(0.005, num(l.thicknessMm, 50, THICKNESS_LIMITS_MM.max) / 1000), color: colorOf(l.layer) })),
  };
  const totals = sectionTotals({
    carriagewayWidthM: drawn.carriagewayM,
    medianWidthM: drawn.medianM,
    shoulderWidthM: drawn.shoulderM,
    layers: drawn.layers.map((l) => ({ layer: l.key, thicknessM: l.thicknessM })),
  });

  const setWidth = (f: WidthField, v: string) => setAnswers((a) => ({ ...a, [f]: v }));
  const setLayer = (layer: string, change: Partial<CrossSectionAnswers["layers"][number]>) =>
    setAnswers((a) => ({ ...a, layers: a.layers.map((l) => (l.layer === layer ? { ...l, ...change } : l)) }));

  const submit = () => {
    if (!checked.ok) return;
    save.mutate(checked.input, {
      onSuccess: (m) => {
        toast("ok", `${L("cross_section")} saved`);
        onDone(m);
      },
    });
  };
  const error = save.error instanceof ApiError ? save.error : save.error ? new ApiError(0, save.error.message, null) : null;
  const changed = JSON.stringify(answers) !== JSON.stringify(initial);
  const carriageway = L("carriageway");
  const included = answers.layers.filter((l) => l.included).length;
  // Shown top down, as the drawing reads; kept bottom up in the answers, as the pack orders them.
  const rows = [...answers.layers].reverse();

  return (
    <section className="flex min-h-0 flex-col overflow-hidden rounded-2xl border border-line bg-white shadow-sm" aria-label="Model setup" data-testid="road-setup">
      <header className="flex flex-wrap items-center gap-x-6 gap-y-3 border-b border-line px-5 py-3.5">
        <div className="flex min-w-0 items-center gap-3">
          <div className="grid size-9 shrink-0 place-items-center rounded-xl bg-brand-100 text-brand-600">
            <Route className="size-5" />
          </div>
          <div className="min-w-0">
            <h2 className="truncate text-[0.9375rem] font-semibold text-ink">Build your model in 1 minute</h2>
            <p className="truncate text-[0.8125rem] text-muted">
              {model.alignment
                ? `${L("cross_section")} of ${model.alignment.name}, ${formatLength(model.alignment.lengthM)}, the same all along`
                : `${L("cross_section")}, the same all along`}
            </p>
          </div>
        </div>
        <button type="button" onClick={onCancel} className="ml-auto grid size-8 place-items-center rounded-full text-muted hover:bg-slate-100 hover:text-ink" aria-label="Close setup">
          <X className="size-4" />
        </button>
      </header>

      {!model.alignment && <NoAlignment projectId={projectId} soft />}

      <form
        className="grid min-h-0 flex-1 gap-6 p-5 lg:grid-cols-[minmax(0,23rem)_minmax(0,1fr)]"
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
        noValidate
      >
        <div className="space-y-5">
          <fieldset>
            <legend className="mb-2 text-[0.8125rem] font-semibold uppercase tracking-wide text-muted">Widths</legend>
            <div className="space-y-3">
              <NumberField
                label={`${carriageway} per side`}
                value={answers.carriagewayWidthM}
                onChange={(v) => setWidth("carriagewayWidthM", v)}
                unit="m"
                step={0.25}
                places={3}
                min={0.25}
                max={WIDTH_LIMITS.carriagewayWidthM.max}
                error={errors.carriagewayWidthM}
                hint={`Each of ${L("lhs")} and ${L("rhs")}`}
              />
              <div className="grid grid-cols-2 gap-3">
                <NumberField
                  label={L("median")}
                  value={answers.medianWidthM}
                  onChange={(v) => setWidth("medianWidthM", v)}
                  unit="m"
                  step={0.25}
                  places={3}
                  min={0}
                  max={WIDTH_LIMITS.medianWidthM.max}
                  error={errors.medianWidthM}
                  hint={drawn.medianM === 0 && !errors.medianWidthM ? "0 for an undivided road" : undefined}
                />
                <NumberField
                  label={`${L("shoulder")} per side`}
                  value={answers.shoulderWidthM}
                  onChange={(v) => setWidth("shoulderWidthM", v)}
                  unit="m"
                  step={0.25}
                  places={3}
                  min={0}
                  max={WIDTH_LIMITS.shoulderWidthM.max}
                  error={errors.shoulderWidthM}
                />
              </div>
            </div>
          </fieldset>

          <fieldset>
            <legend className="mb-2 flex w-full items-center text-[0.8125rem] font-semibold uppercase tracking-wide text-muted">{L("layer", "many")}, top down</legend>
            <ul className="divide-y divide-line rounded-xl border border-line" role="list">
              {rows.map((l) => {
                const def = defaults.layers.find((d) => d.layer === l.layer)?.thicknessMm ?? "";
                const err = errors[`layer:${l.layer}`];
                return (
                  <li
                    key={l.layer}
                    className={cn("px-3 py-2 transition-colors", hot === l.layer && "bg-brand-50/60", !l.included && "bg-slate-50/60")}
                    onMouseEnter={() => setHot(l.layer)}
                    onMouseLeave={() => setHot(null)}
                  >
                    <div className="flex items-center gap-3">
                      <label className="flex min-w-0 flex-1 items-center gap-2.5">
                        <input
                          type="checkbox"
                          checked={l.included}
                          onChange={(e) => setLayer(l.layer, { included: e.target.checked })}
                          className="size-4 rounded accent-brand-600"
                          aria-label={`Use ${L(l.layer)}`}
                        />
                        <span className="size-3 shrink-0 rounded-[3px]" style={{ background: l.included ? colorOf(l.layer) : "#e6e8ee" }} />
                        <span className={cn("truncate text-[0.875rem] font-medium", l.included ? "text-ink" : "text-muted line-through decoration-slate-300")}>{L(l.layer)}</span>
                      </label>
                      <NumberField
                        compact
                        label={`${L(l.layer)} thickness`}
                        value={l.thicknessMm}
                        onChange={(v) => setLayer(l.layer, { thicknessMm: v })}
                        onFocus={() => setHot(l.layer)}
                        onBlur={() => setHot(null)}
                        unit="mm"
                        step={5}
                        places={1}
                        min={5}
                        max={THICKNESS_LIMITS_MM.max}
                        className={cn("w-40 shrink-0", !l.included && "pointer-events-none opacity-40")}
                      />
                    </div>
                    {(err || (l.included && def && l.thicknessMm !== def)) && (
                      <div className="mt-1 flex items-center justify-end gap-2 text-[0.75rem]">
                        {err ? (
                          <span className="text-bad">{err}</span>
                        ) : (
                          <button type="button" onClick={() => setLayer(l.layer, { thicknessMm: def })} className="inline-flex items-center gap-1 text-muted hover:text-brand-700">
                            <RotateCcw className="size-3" /> Default {def} mm
                          </button>
                        )}
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
            {errors.layers && <p className="mt-1.5 text-[0.8125rem] text-bad">{errors.layers}</p>}
          </fieldset>
        </div>

        <div className="flex min-w-0 flex-col gap-4">
          <div className="grid grid-cols-3 gap-2">
            <StatTile small label="Full width" value={`${totals.fullWidthM.toFixed(2)} m`} sub={drawn.medianM > 0 ? `Divided, ${inSentence(L("median"))} ${drawn.medianM} m` : "Undivided"} />
            <StatTile small label="Pavement depth" value={`${Math.round(totals.depthM * 1000)} mm`} sub={`${included} ${inSentence(included === 1 ? L("layer") : L("layer", "many"))}`} tone="peach" />
            <StatTile small label={`${carriageway} total`} value={`${(2 * drawn.carriagewayM).toFixed(2)} m`} sub={`2 x ${drawn.carriagewayM} m`} tone="blue" />
          </div>
          <div className="rounded-xl border border-line bg-white">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-4 py-2.5">
              <p className="text-[0.8125rem] font-semibold text-ink">Section, looking along the {inSentence(L("chainage"))}</p>
              <Segmented
                value={scale}
                onChange={setScale}
                options={[
                  { value: "true", label: "True scale" },
                  { value: "exaggerated", label: "Exaggerated" },
                ]}
                className="[&>button]:px-3 [&>button]:py-1 [&>button]:text-[0.8125rem]"
              />
            </div>
            <div className="px-3 py-3">
              <SectionDrawing
                carriagewayM={drawn.carriagewayM}
                medianM={drawn.medianM}
                shoulderM={drawn.shoulderM}
                layers={drawn.layers}
                exaggerate={scale === "exaggerated"}
                hot={hot}
                onHot={setHot}
                sideLabels={{ lhs: L("lhs"), rhs: L("rhs") }}
                partLabels={{ carriageway, median: L("median"), shoulder: L("shoulder") }}
              />
            </div>
          </div>
          {preview && (
            <div className="relative min-h-[16rem] overflow-hidden rounded-xl border border-line bg-canvas" data-testid="road-preview">
              {preview(checked.ok ? checked.input : null)}
            </div>
          )}
        </div>
        <button type="submit" hidden aria-hidden tabIndex={-1} />
      </form>

      <footer className="space-y-3 border-t border-line bg-canvas/60 px-5 py-3">
        {error &&
          (error.status === 404 ? (
            <NoAlignment projectId={projectId} message={error.message} />
          ) : (
            <ErrorNote compact status={error.status} error={error.message} />
          ))}
        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" variant="ghost" onClick={() => setAnswers(initial)} disabled={!changed}>
            <RotateCcw className="size-4" /> Undo changes
          </Button>
          <span className="ml-auto hidden text-[0.8125rem] text-muted sm:block">{checked.ok ? "Ready to build" : "Fix the answers marked in red"}</span>
          <Button size="sm" variant="primary" disabled={!checked.ok} loading={save.isPending} onClick={submit} className="ml-auto sm:ml-0">
            Save and build
          </Button>
        </div>
      </footer>
    </section>
  );
}

/** Where the alignment comes from: the project map on the overview. Soft before saving, firm when the save was refused. */
function NoAlignment({ projectId, message, soft }: { projectId: string; message?: string; soft?: boolean }) {
  const L = useLabels();
  const alignment = inSentence(L("alignment"));
  const link = (
    <Link to="/projects/$projectId" params={{ projectId }} className="inline-flex items-center gap-1 font-medium text-brand-700 underline underline-offset-2">
      <MapPinned className="size-3.5" /> Import the {alignment} on the {inSentence(L("project"))} map
    </Link>
  );
  if (soft) {
    return (
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-amber-200 bg-amber-50 px-5 py-2.5 text-[0.8125rem] text-amber-900" role="note">
        <span>No {alignment} line yet: the model is drawn along it once it is imported.</span>
        {link}
      </div>
    );
  }
  return (
    <ErrorNote compact status={404} error={message ?? `This ${inSentence(L("project"))} has no ${alignment}`}>
      {link} first, then save the {inSentence(L("cross_section"))}.
    </ErrorNote>
  );
}
