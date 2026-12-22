import { useQueryClient } from "@tanstack/react-query";
import { getPack, type SpaceModel, type SpaceTimeline } from "@pmis/shared";
import { AlertTriangle, BookOpen, Box, FileUp, HelpCircle, Layers, Maximize2, Minimize2, PencilRuler, Plus, RotateCw, Ruler, Table2 } from "lucide-react";
import { type CSSProperties, type ReactNode, type RefObject, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Button, EmptyState } from "@/components/ui";
import { useAccess } from "@/features/auth/session";
import { GuideButton } from "@/features/help/GuideButton";
import { legendFor } from "@/features/project/progress-colors";
import { useProject, useProjectId } from "@/features/project/useProject";
import { cn } from "@/lib/cn";
import { formatDate } from "@/lib/format";
import { inSentence, useLabels } from "@/lib/labels";
import type { Project } from "@/lib/types";
import { ViewPresets } from "./CameraRig";
import { buildMassing } from "./geometry/massing";
import { useImmersiveMode } from "./hooks/useImmersiveMode";
import { usePlayback } from "./hooks/usePlayback";
import { spaceKeys, usePlans, useSpaceModel, useSpaceNode, useSpaceTimeline } from "./hooks/useSpace";
import { useSpaceSearch } from "./hooks/useSpaceSearch";
import { PillButton, PillGroup } from "./page/chrome";
import { LayerChips, type RoadGround, RoadTools } from "./page/RoadControls";
import { type ShortcutRow, ShortcutsSheet } from "./page/ShortcutsSheet";
import { SpaceSetup } from "./page/SpaceSetup";
import { SCENE_BG, SpaceSkeleton } from "./page/SpaceSkeleton";
import { useShortcuts } from "./page/useShortcuts";
import { FLOATING_SHADOW } from "./scene-utils";
import { Scene } from "./Scene";
import { SectionSlicer } from "./SectionSlicer";
import { columnsOf } from "./setup/answers";
import { FromDrawingModal } from "./setup/FromDrawingModal";
import { Breadcrumbs, trailOf } from "./ui/Breadcrumbs";
import { ModeSwitch } from "./ui/ModeSwitch";
import { NodePanel } from "./ui/NodePanel";
import { SpaceTable } from "./ui/SpaceTable";
import { webglShown } from "@/components/webgl/WebGLGate";
import { spaceTableRows } from "./ui/table-rows";
import { TimelineSummary, TimeSlider } from "./ui/TimeSlider";
import { floorAppearance } from "./view-model/floor-appearance";
import { frameAt } from "./view-model/frame-at";
import { sectionOpening } from "./view-model/section";
import { CAMERA_PRESETS, type CameraPresetName, type SpaceColorSettings } from "./view-model/types";

/**
 * The 3D space of a project (ADR 0027), at /projects/:projectId/space. Loaded lazily, so three.js is only fetched here.
 * Loads the model and its timeline, then shows the setup wizard until the model has shapes, and the scene with its
 * chrome once it does. Everything a person may want to share (selection, mode, date, view, explode, layers) is in
 * the URL.
 */
export function SpacePage(): ReactNode {
  const projectId = useProjectId();
  const project = useProject();
  const model = useSpaceModel(projectId);
  const timeline = useSpaceTimeline(projectId);
  const qc = useQueryClient();
  const { can } = useAccess();
  const [setup, setSetup] = useState<{ columnNodeId: string | null } | null>(null);
  const [intro, setIntro] = useState(false);
  const [fromDrawing, setFromDrawing] = useState(false);
  // The first setup was closed: an empty state offers it again.
  const [dismissed, setDismissed] = useState(false);
  const L = useLabels();

  const kind = model.data?.space.kind ?? (project.data ? getPack(project.data.vertical).space.kind : null);
  const needsSetup = useMemo(() => (model.data ? !hasShapes(model.data) : false), [model.data]);

  if (model.error || project.error) {
    return (
      <Frame>
        <div className={cn("grid h-full place-items-center p-6", SCENE_BG)}>
          <div className="max-w-sm text-center" role="alert">
            <div className="mx-auto mb-4 grid size-12 place-items-center rounded-full bg-red-50 text-bad">
              <AlertTriangle className="size-5" />
            </div>
            <p className="font-semibold text-ink">Could not load the 3D model</p>
            <p className="mt-1 text-sm text-muted">{(model.error ?? project.error)?.message ?? "Something went wrong"}</p>
            <Button size="sm" className="mt-5" onClick={() => void Promise.all([model.refetch(), project.refetch(), timeline.refetch()])}>
              <RotateCw className="size-3.5" /> Try again
            </Button>
          </div>
        </div>
      </Frame>
    );
  }
  if (!model.data || !project.data) {
    return (
      <Frame>
        <SpaceSkeleton kind={kind} />
      </Frame>
    );
  }

  const settings = project.data.settings;
  const canEdit = can("locations", "edit");
  const canTrace = canEdit && can("design", "view") && model.data.space.kind === "stack";
  const drawingModal = fromDrawing && (
    <FromDrawingModal
      projectId={projectId}
      model={model.data}
      onClose={() => setFromDrawing(false)}
      onBuilt={() => {
        setFromDrawing(false);
        setSetup(null);
        setDismissed(false);
        setIntro(true);
      }}
    />
  );
  if (needsSetup && (!canEdit || (dismissed && !setup))) {
    return (
      <Frame>
        <div className={cn("grid h-full place-items-center p-6", SCENE_BG)}>
          <EmptyState
            icon={Box}
            title="The 3D model is not set up yet"
            body={canEdit ? "Answer a few questions and the model builds itself in a minute." : `Someone who can edit ${inSentence(L("location", "many"))} builds it in a minute from this page.`}
            action={
              canEdit ? (
                <Button variant="primary" onClick={() => setDismissed(false)}>
                  Build the 3D model
                </Button>
              ) : undefined
            }
          />
        </div>
      </Frame>
    );
  }
  if (setup || needsSetup) {
    return (
      <Frame>
        {drawingModal}
        {canTrace && (
          <div className="absolute bottom-16 right-4 z-20">
            <Button size="sm" onClick={() => setFromDrawing(true)} data-testid="space-from-drawing">
              <FileUp className="size-4" /> Build from drawings
            </Button>
          </div>
        )}
        <SpaceSetup
          projectId={projectId}
          model={model.data}
          columnNodeId={setup?.columnNodeId ?? null}
          settings={settings}
          onDone={() => {
            void qc.invalidateQueries({ queryKey: spaceKeys.timeline(projectId) });
            setSetup(null);
            setIntro(true);
          }}
          onCancel={() => {
            setSetup(null);
            setDismissed(true);
          }}
        />
      </Frame>
    );
  }

  return (
    <Frame>
      {drawingModal}
      <SpaceView
        project={project.data}
        model={model.data}
        timeline={timeline.data ?? null}
        timelineError={timeline.error}
        onRetryTimeline={() => void timeline.refetch()}
        settings={settings}
        intro={intro}
        onIntroDone={() => setIntro(false)}
        onEditModel={canEdit ? (columnNodeId) => setSetup({ columnNodeId }) : undefined}
        onFromDrawing={canTrace ? () => setFromDrawing(true) : undefined}
      />
    </Frame>
  );
}

function Frame({ children }: { children: ReactNode }) {
  return (
    <div data-testid="space-page" className="relative h-full min-h-[32rem] overflow-hidden">
      {children}
    </div>
  );
}

/** Whether the model has anything to draw: a level with a shape (stack), or a cross-section on an alignment (corridor). */
function hasShapes(model: SpaceModel): boolean {
  if (model.space.kind === "corridor") return model.crossSection !== null && model.alignment !== null;
  return model.origin !== null && buildMassing(model.nodes, model.space, model.origin).length > 0;
}

/** The panel's width over the canvas; the chrome on the left keeps clear of it. */
const PANEL_W = "min(30rem, 46%)";
/** The same in pixels for a canvas width, with the panel's margin and a gap: what the camera frames clear of. */
const panelCover = (width: number) => Math.min(480, 0.46 * width) + 24;

function SpaceView({
  project,
  model,
  timeline,
  timelineError,
  onRetryTimeline,
  settings,
  intro,
  onIntroDone,
  onEditModel,
  onFromDrawing,
}: {
  project: Project;
  model: SpaceModel;
  timeline: SpaceTimeline | null;
  timelineError: Error | null;
  onRetryTimeline: () => void;
  settings: SpaceColorSettings;
  intro: boolean;
  onIntroDone: () => void;
  onEditModel?: (columnNodeId: string | null) => void;
  onFromDrawing?: () => void;
}) {
  const L = useLabels();
  const qc = useQueryClient();
  const [search, update] = useSpaceSearch();
  const [reframe, setReframe] = useState(0);
  const introTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(introTimer.current), []);
  // Arriving from "Show in 3D" (plans on, a level selected) shows that level alone, else the levels above hide its plan.
  const [isolatedRaw, setIsolatedId] = useState<string | null>(() =>
    search.plans && search.node && model.space.kind === "stack" && model.nodes.some((n) => n.id === search.node && n.nodeType === (model.space as { level: string }).level) ? search.node : null,
  );
  // Without WebGL there is no model to look at, so the table is there from the start.
  const [tableOpen, setTableOpen] = useState(() => !webglShown());
  const [helpOpen, setHelpOpen] = useState(false);
  const closeHelp = useCallback(() => setHelpOpen(false), []);
  const [immersive, setImmersive] = useImmersiveMode();
  const road = model.space.kind === "corridor";
  const plans = usePlans(model.projectId, !road);
  const [section, setSection] = useState<number | null>(null);
  const [flying, setFlying] = useState(false);
  const [ground, setGround] = useState<RoadGround>("terrain");
  // Columns with no outline yet are not drawn, so the view says how many are missing and offers to add them.
  const unplaced = useMemo(() => columnsOf(model).filter((c) => !c.shape?.footprint), [model]);

  const nodeById = useMemo(() => new Map(model.nodes.map((n) => [n.id, n])), [model.nodes]);
  const selectedId = search.node && nodeById.has(search.node) ? search.node : null;
  // Isolation belongs to the selection it was made from: selecting outside it shows everything again.
  const isolatedId = isolatedRaw && selectedId && isAncestorOrSelf(nodeById, isolatedRaw, selectedId) ? isolatedRaw : null;
  const mode = search.mode ?? "progress";
  const view = search.view ?? "3d";
  const explode = search.explode ?? 0;
  const showPlans = search.plans === true;
  const layers = search.layers ?? [];

  const frames = useMemo(() => timeline?.frames.map((f) => f.date) ?? [], [timeline]);
  const frame = timeline ? frameAt(timeline, search.at) : null;
  const at = frame?.date ?? null;
  const today = timeline?.today ?? null;
  const ai = timeline?.ai ?? NO_AI;

  const select = useCallback((id: string | null) => update({ node: id ?? undefined }), [update]);
  const setAt = useCallback((date: string) => update({ at: date === today ? undefined : date }, "replace"), [update, today]);
  const playback = usePlayback(frames, at, setAt);
  const setView = (v: CameraPresetName) => {
    if (v !== view) update({ view: v });
    setReframe((n) => n + 1);
  };
  const toggleExplode = () => update({ explode: explode > 0 ? 0 : 1 });

  // A comment thread closed: its count on the panel may have moved.
  const thread = search.thread;
  const hadThread = useRef(thread);
  useEffect(() => {
    if (hadThread.current && !thread) void qc.invalidateQueries({ queryKey: spaceKeys.nodes(project.id) });
    hadThread.current = thread;
  }, [thread, qc, project.id]);


  const stepBack = () => {
    if (flying) return setFlying(false);
    if (section !== null) return setSection(null);
    // Without real full screen (the browser refused it) Esc reaches the page: leave immersive mode first.
    if (immersive) return setImmersive(false);
    if (isolatedId) return setIsolatedId(null);
    if (selectedId) return select(nodeById.get(selectedId)?.parentId ?? null);
    if (tableOpen) setTableOpen(false);
  };
  const stepFrame = (by: number) => {
    if (!frames.length || at === null) return;
    playback.stop();
    const next = frames[Math.min(frames.length - 1, Math.max(0, frames.indexOf(at) + by))];
    if (next && next !== at) setAt(next);
  };
  const toggleSection = () => {
    const alignment = model.alignment;
    if (!alignment) return;
    // Opens where there is something to see: the selected stretch, else the first stretch behind plan.
    const selected = selectedId ? (nodeById.get(selectedId) ?? null) : null;
    setSection((s) => (s === null ? sectionOpening({ startChainage: alignment.startChainage, endChainage: alignment.endChainage, selected, frame }) : null));
  };

  useShortcuts({
    "1": () => setView(CAMERA_PRESETS[0]),
    "2": () => setView(CAMERA_PRESETS[1]),
    "3": () => setView(CAMERA_PRESETS[2]),
    "4": () => setView(CAMERA_PRESETS[3]),
    e: toggleExplode,
    " ": playback.toggle,
    t: () => setTableOpen((o) => !o),
    f: () => setImmersive(),
    "?": () => setHelpOpen((o) => !o),
    Escape: stepBack,
    ArrowLeft: () => stepFrame(-1),
    ArrowRight: () => stepFrame(1),
    ...(road ? { s: toggleSection, g: () => setFlying((f) => !f) } : {}),
  });

  const node = useSpaceNode(project.id, selectedId);
  const trail = useMemo(() => trailOf(model.nodes, selectedId), [model.nodes, selectedId]);
  const rootId = useMemo(() => model.nodes.find((n) => n.parentId === null)?.id ?? null, [model.nodes]);
  const summaryId = selectedId ?? rootId;
  const figures = frame?.nodes.find((n) => n.id === summaryId) ?? null;

  const rows = useMemo(
    () => (tableOpen ? spaceTableRows(model, frame, ai, settings, (id) => floorAppearance(nodeById.get(id)!, mode, frame, settings, ai, L).color) : []),
    [tableOpen, model, frame, ai, settings, nodeById, mode, L],
  );
  const legend = useMemo(() => {
    // A copy: the progress legend is a shared constant.
    const items: { label: string; color?: string; swatch?: ReactNode }[] = [...legendFor(mode, settings, L)];
    // Variance and schedule colour behind plan amber already; the other modes mark it with a dot.
    if (mode === "progress" || mode === "ai") items.push({ label: `Over ${settings.statusDelayedPts} pts ${inSentence(L("behind_plan"))}`, swatch: <span className="size-2 rounded-full bg-behind" /> });
    return items;
  }, [mode, settings, L]);
  const note =
    mode === "ai" ? `AI marked where it differs from reported by ${settings.aiVarianceThresholdPts} pts or more` : at && today && at > today ? "After today the plan moves; work done stays as of today" : null;

  const panelOpen = selectedId !== null;
  // The camera frames between the controls at the top and the bottom of the canvas, measured, so it also holds on a
  // tablet where they wrap, and when the table or the section card opens.
  const topBar = useRef<HTMLDivElement>(null);
  const bottomBar = useRef<HTMLDivElement>(null);
  const chromeY = useChromeInsets(topBar, bottomBar);
  const shortcuts: ShortcutRow[] = [
    { keys: ["1", "2", "3", "4"], does: "Camera views" },
    { keys: ["E"], does: road ? "Peel the layers" : "Explode" },
    { keys: ["Space"], does: "Play or pause" },
    { keys: ["←", "→"], does: "Step a month" },
    { keys: ["T"], does: "Table" },
    { keys: ["F"], does: "Full screen" },
    ...(road
      ? [
          { keys: ["S"], does: "Section cut" },
          { keys: ["G"], does: "Fly along" },
        ]
      : []),
    { keys: ["Esc"], does: "Step back" },
    { keys: ["Dbl-click"], does: "Show one alone" },
  ];

  return (
    <div className="h-full" style={{ "--panel-w": PANEL_W, "--chrome-right": panelOpen ? "calc(var(--panel-w) + 0.75rem)" : "0px", "--chrome-bottom": `${chromeY[1]}px` } as CSSProperties}>
      <Scene
        model={model}
        frame={frame}
        ai={ai}
        mode={mode}
        view={intro ? (view === "top" ? "south" : "top") : view}
        reframe={reframe}
        explode={explode}
        plans={plans.data?.placements}
        showPlans={showPlans}
        layers={layers}
        settings={settings}
        selectedId={selectedId}
        onSelect={select}
        isolatedId={isolatedId}
        onIsolate={setIsolatedId}
        onReady={() => {
          if (!intro) return;
          // The celebratory fly-in after the setup: from straight above down to the chosen view.
          introTimer.current = setTimeout(() => {
            onIntroDone();
            setReframe((n) => n + 1);
          }, 250);
        }}
        terrain={ground !== "flat"}
        satellite={ground === "satellite"}
        section={section}
        onSectionChange={setSection}
        flying={flying}
        onFlyingChange={setFlying}
        rightInset={panelOpen ? panelCover : undefined}
        insetY={chromeY}
      >
        <div
          className="pointer-events-none absolute inset-0 z-10 transition-[right] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none"
          style={{ right: "var(--chrome-right)" }}
          data-testid="space-chrome"
        >
          <div ref={topBar} className="flex flex-wrap items-start justify-between gap-3 p-3" data-crumbs-room>
            <div className="flex min-w-0 flex-col items-start gap-2">
              <Breadcrumbs trail={trail} rootLabel={project.name} onSelect={select} className="pointer-events-auto" />
              <ModeSwitch value={mode} onChange={(m) => update({ mode: m })} legend={legend} note={note} className="pointer-events-auto" />
            </div>
            <div className="ml-auto flex flex-col items-end gap-2">
              <div className="flex flex-col items-end gap-2">
                <ViewPresets view={view} onChange={setView} className="pointer-events-auto" />
                <PillGroup label="View tools" className="pointer-events-auto">
                  {!road && !!plans.data?.placements.length && <PillButton icon={Ruler} label="Plans" pressed={showPlans} onClick={() => update({ plans: !showPlans })} testId="space-plans" />}
                  {!road && <PillButton icon={Layers} label="Explode" pressed={explode > 0} onClick={toggleExplode} shortcut="E" testId="space-explode" />}
                  <PillButton icon={Table2} label="Table" iconOnly pressed={tableOpen} onClick={() => setTableOpen((o) => !o)} shortcut="T" testId="space-table-toggle" />
                  <PillButton
                    icon={immersive ? Minimize2 : Maximize2}
                    label={immersive ? "Leave full screen" : "Full screen"}
                    iconOnly
                    pressed={immersive}
                    onClick={() => setImmersive()}
                    shortcut="F"
                    testId="space-immersive"
                  />
                  {onFromDrawing && <PillButton icon={FileUp} label="Build from drawings" iconOnly onClick={onFromDrawing} testId="space-from-drawing" />}
                  {onEditModel && (
                    <PillButton
                      icon={PencilRuler}
                      label="Edit model"
                      iconOnly
                      onClick={() => onEditModel(columnOf(model, nodeById, selectedId))}
                      testId="space-edit-model"
                    />
                  )}
                  {/* Test companies only: the test steps for this page (ADR 0029). */}
                  <GuideButton
                    trigger={({ open, onToggle }) => <PillButton icon={BookOpen} label="Test guide for this page" iconOnly pressed={open} onClick={onToggle} testId="page-guide-button" />}
                  />
                  <span data-shortcuts-toggle>
                    <PillButton icon={HelpCircle} label="Keyboard shortcuts" iconOnly pressed={helpOpen} onClick={() => setHelpOpen((o) => !o)} shortcut="?" />
                  </span>
                </PillGroup>
                {onEditModel && model.space.kind === "stack" && unplaced.length > 0 && (
                  <PillGroup label="Missing from the model" className="pointer-events-auto">
                    <PillButton
                      icon={Plus}
                      label={`${unplaced.length} ${inSentence(L(model.space.column, unplaced.length === 1 ? "one" : "many"))} not placed - add`}
                      // One left opens straight on its outline; several open the list to pick from.
                      onClick={() => onEditModel(unplaced.length === 1 ? unplaced[0]!.id : null)}
                      testId="space-add-columns"
                    />
                  </PillGroup>
                )}
              </div>
              {road && model.crossSection && (
                <>
                  <RoadTools
                    peeled={explode > 0}
                    onPeel={toggleExplode}
                    section={section !== null}
                    onSection={toggleSection}
                    flying={flying}
                    onFly={() => setFlying((f) => !f)}
                    ground={ground}
                    onGround={setGround}
                    canFly={model.alignment !== null}
                  />
                  <LayerChips crossSection={model.crossSection} visible={layers} onChange={(next) => update({ layers: next })} className="pointer-events-auto max-w-[34rem] justify-end" />
                </>
              )}
              <ShortcutsSheet open={helpOpen} rows={shortcuts} onClose={closeHelp} />
            </div>
          </div>

          <div ref={bottomBar} className="absolute inset-x-3 bottom-3 flex flex-col items-stretch gap-2">
            {section !== null && model.crossSection && model.alignment && (
              <SectionSlicer
                crossSection={model.crossSection}
                frame={frame}
                startChainage={model.alignment.startChainage}
                endChainage={model.alignment.endChainage}
                chainage={section}
                onChainageChange={setSection}
                onClose={() => setSection(null)}
                className="self-start"
              />
            )}
            {tableOpen && (
              <div data-label-obstacle className={cn("pointer-events-auto max-h-[min(24rem,42vh)] w-full max-w-[52rem] overflow-hidden rounded-2xl bg-white/95 ring-1 ring-black/[0.06] backdrop-blur", FLOATING_SHADOW)} data-testid="space-table">
                <SpaceTable
                  rows={rows}
                  selectedId={selectedId}
                  onSelect={select}
                  caption={at ? `As of ${formatDate(at)}` : undefined}
                  className="max-h-[min(24rem,42vh)] overflow-y-auto rounded-none bg-transparent shadow-none ring-0"
                />
              </div>
            )}
            {timeline && at && today ? (
              <TimeSlider
                frames={frames}
                at={at}
                today={today}
                onChange={(d) => {
                  playback.stop();
                  setAt(d);
                }}
                playing={playback.playing}
                onPlayToggle={playback.toggle}
                summary={<TimelineSummary achieved={figures?.percent ?? null} planned={figures?.plannedPercent ?? null} delayedPts={settings.statusDelayedPts} />}
                className="pointer-events-auto"
              />
            ) : timelineError ? (
              <div data-label-obstacle className={cn("pointer-events-auto flex items-center gap-3 rounded-2xl bg-white/95 px-4 py-3 text-[0.8125rem] ring-1 ring-black/[0.06]", FLOATING_SHADOW)} role="alert">
                <AlertTriangle className="size-4 text-warn" />
                <span className="flex-1 text-muted">The timeline did not load, so the colours show no work yet.</span>
                <Button size="sm" onClick={onRetryTimeline}>
                  <RotateCw className="size-3.5" /> Try again
                </Button>
              </div>
            ) : (
              <div data-label-obstacle className="h-[4.25rem] animate-pulse rounded-2xl bg-white/80 ring-1 ring-black/[0.04]" aria-label="Loading the timeline" />
            )}
          </div>
        </div>

        <NodePanel
          open={panelOpen}
          summary={node.data}
          loading={node.isLoading}
          error={node.error}
          onRetry={() => void node.refetch()}
          projectId={project.id}
          vertical={project.vertical}
          settings={settings}
          onClose={() => select(null)}
          className="w-[var(--panel-w)]"
        />
      </Scene>
    </div>
  );
}

const NO_AI: SpaceTimeline["ai"] = [];

/** The heights the bar at the top and the stack at the bottom of the canvas cover, kept up to date as they change. */
function useChromeInsets(top: RefObject<HTMLDivElement | null>, bottom: RefObject<HTMLDivElement | null>): readonly [number, number] {
  const [insets, setInsets] = useState<readonly [number, number]>([120, 84]);
  useLayoutEffect(() => {
    const t = top.current;
    const b = bottom.current;
    if (!t || !b) return;
    const measure = () => {
      // The bottom stack sits 0.75rem above the edge; its own height plus that margin is covered.
      const next = [Math.round(t.offsetHeight), Math.round(b.offsetHeight + 12)] as const;
      setInsets((now) => (now[0] === next[0] && now[1] === next[1] ? now : next));
    };
    const watch = new ResizeObserver(measure);
    watch.observe(t);
    watch.observe(b);
    measure();
    return () => watch.disconnect();
  }, [top, bottom]);
  return insets;
}

function isAncestorOrSelf(byId: Map<string, SpaceModel["nodes"][number]>, ancestorId: string, nodeId: string): boolean {
  for (let n = byId.get(nodeId); n; n = n.parentId ? byId.get(n.parentId) : undefined) if (n.id === ancestorId) return true;
  return false;
}

/** The column (tower) the selection is in or is, for "Edit model": the wizard opens on it. */
function columnOf(model: SpaceModel, byId: Map<string, SpaceModel["nodes"][number]>, nodeId: string | null): string | null {
  if (model.space.kind !== "stack" || !nodeId) return null;
  const column = model.space.column;
  for (let n = byId.get(nodeId); n; n = n.parentId ? byId.get(n.parentId) : undefined) if (n.nodeType === column) return n.id;
  return null;
}
