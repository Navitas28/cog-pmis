import { getPack, type SpaceMode } from "@pmis/shared";
import { Box, Layers } from "lucide-react";
import { useState } from "react";
import { Page } from "@/components/Page";
import { Card, CardBody, EmptyState, PageLoading } from "@/components/ui";
import { legendFor } from "@/features/project/progress-colors";
import { useProject } from "@/features/project/useProject";
import { cn } from "@/lib/cn";
import { useLabels } from "@/lib/labels";
import { FLOATING_SHADOW, ViewPresets } from "./CameraRig";
import { buildingModel, buildingTimeline } from "./fixtures";
import { Scene } from "./Scene";
import type { CameraPresetName } from "./view-model/types";

/**
 * The 3D space of a project (ADR 0027), at /projects/:projectId/space. Loaded lazily, so three.js is only fetched here.
 * The canvas fills the main area edge to edge, with the title, view presets, explode and legend floating over it.
 * Draws the building fixture until the model and timeline hooks are wired in (plan Wave 2, W6).
 */
export function SpacePage() {
  const project = useProject();
  const L = useLabels();
  const [view, setView] = useState<CameraPresetName>("3d");
  const [reframe, setReframe] = useState(0);
  const [exploded, setExploded] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [isolatedId, setIsolatedId] = useState<string | null>(null);
  const mode: SpaceMode = "progress";

  if (project.isLoading || !project.data) return <PageLoading />;
  if (getPack(project.data.vertical).space.kind === "corridor") {
    return (
      <Page title="3D view" subtitle={project.data.name}>
        <div data-testid="space-page">
          <Card>
            <CardBody>
              <EmptyState icon={Box} title="The 3D road view is on its way" body="The corridor, its layers and the section cut land next." />
            </CardBody>
          </Card>
        </div>
      </Page>
    );
  }
  const model = buildingModel;
  const timeline = buildingTimeline;
  const frame = timeline.frames.find((f) => f.date === timeline.today) ?? timeline.frames.at(-1) ?? null;
  const settings = project.data.settings;

  return (
    <div data-testid="space-page" className="relative h-full min-h-[32rem]">
      <Scene
        model={model}
        frame={frame}
        ai={timeline.ai}
        mode={mode}
        view={view}
        reframe={reframe}
        explode={exploded ? 1 : 0}
        layers={[]}
        settings={settings}
        selectedId={selectedId}
        onSelect={setSelectedId}
        isolatedId={isolatedId}
        onIsolate={setIsolatedId}
      >
        <div className="pointer-events-none absolute inset-x-0 top-0 flex items-start justify-between gap-4 p-5">
          <div className={cn("pointer-events-auto rounded-2xl bg-white/90 px-4 py-2.5 ring-1 ring-black/[0.06] backdrop-blur", FLOATING_SHADOW)}>
            <h1 className="text-[0.9375rem] font-semibold leading-tight text-ink">3D view</h1>
            <p className="mt-0.5 max-w-[22rem] truncate text-xs text-muted">{project.data.name}</p>
          </div>
          <div className="pointer-events-auto flex items-center gap-2">
            <ViewPresets
              view={view}
              onChange={(v) => {
                setView(v);
                setReframe((n) => n + 1);
              }}
            />
            <button
              type="button"
              aria-pressed={exploded}
              onClick={() => setExploded((e) => !e)}
              className={cn(
                "flex h-10 items-center gap-2 rounded-full px-4 text-[0.8125rem] font-medium ring-1 backdrop-blur transition-colors",
                FLOATING_SHADOW,
                exploded ? "bg-brand-600 text-white ring-brand-600" : "bg-white/95 text-ink ring-black/[0.06] hover:text-brand-700",
              )}
            >
              <Layers className="size-4" strokeWidth={1.75} />
              Explode
            </button>
          </div>
        </div>
        <div className={cn("pointer-events-none absolute bottom-5 left-5 flex max-w-[calc(100%-2.5rem)] flex-wrap items-center gap-x-4 gap-y-1.5 rounded-2xl bg-white/90 px-4 py-2.5 text-xs text-muted ring-1 ring-black/[0.06] backdrop-blur", FLOATING_SHADOW)}>
          {legendFor(mode, settings, L).map((l) => (
            <span key={l.label} className="inline-flex items-center gap-1.5">
              <span className="size-2.5 rounded-[3px] ring-1 ring-inset ring-black/[0.06]" style={{ background: l.color }} />
              {l.label}
            </span>
          ))}
          {/* Variance and schedule colour behind plan amber already; the other modes mark it with a dot. */}
          {(mode === "progress" || mode === "ai") && (
            <span className="inline-flex items-center gap-1.5">
              <span className="size-2 rounded-full bg-behind" />
              {`More than ${settings.statusDelayedPts} pts behind plan`}
            </span>
          )}
        </div>
      </Scene>
    </div>
  );
}
