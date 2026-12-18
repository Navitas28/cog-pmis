import { Canvas } from "@react-three/fiber";
import { Download, Layers, Maximize } from "lucide-react";
import { useCallback, useMemo, useState } from "react";
import type { CadBox } from "@pmis/shared";
import { Button } from "@/components/ui";
import { cn } from "@/lib/cn";
import { WebGLGate } from "@/components/webgl/WebGLGate";
import { fitBox, fitView, type View } from "../drawing/fit";
import { onWhite } from "../drawing/palette";
import { CadLayers } from "../render/CadLayers";
import { CadTexts } from "../render/CadTexts";
import { useCadDrawing } from "../worker/useCadDrawing";
import { CadControls } from "./CadControls";
import { CadThumbnailFallback } from "./CadThumbnailFallback";
import { type CadMarker, PickLayer } from "./PickLayer";

export interface CadViewer2DProps {
  /** The drawing document (gzip JSON), as the API serves it. */
  drawingUrl: string;
  thumbnailUrl: string | null;
  /** The original file, for "Download". */
  downloadUrl: string;
  title: string;
  /** A click on the drawing gives its coordinates (picking reference points); a drag still pans. */
  onPick?: (point: [number, number]) => void;
  /** Points already picked, drawn on the drawing. */
  markers?: CadMarker[];
  /** Outlines drawn over the drawing, each x, y pairs (a room found by picking inside). */
  outlines?: number[][];
  /** Height of the drawing area, for a smaller viewer inside a dialog. */
  className?: string;
}

/**
 * Draws a drawing document in 2D (ADR 0038): drag to pan, scroll to zoom to the cursor, Fit, areas to jump between
 * plans of a sheet, and layers that can be switched off. The page gives it a new key for each version, so a version
 * always opens fitted. Without WebGL it shows the thumbnail and the download.
 */
export function CadViewer2D(props: CadViewer2DProps) {
  return (
    <WebGLGate fallback={<CadThumbnailFallback thumbnailUrl={props.thumbnailUrl} downloadUrl={props.downloadUrl} title={props.title} reason="This browser cannot draw the drawing." />}>
      <Viewer {...props} />
    </WebGLGate>
  );
}

function Viewer({ drawingUrl, thumbnailUrl, downloadUrl, title, onPick, markers, outlines, className }: CadViewer2DProps) {
  const state = useCadDrawing(drawingUrl);
  if (state.status === "failed") {
    return <CadThumbnailFallback thumbnailUrl={thumbnailUrl} downloadUrl={downloadUrl} title={title} reason={`${state.message}. Download the file to open it in a CAD app.`} />;
  }
  if (state.status === "loading") {
    return (
      <div role="img" aria-label={title} className="grid h-[70vh] w-full place-items-center rounded-lg border border-line bg-white text-sm text-muted">
        {state.progress}
      </div>
    );
  }
  return <Ready meta={state.meta} batches={state.batches} downloadUrl={downloadUrl} title={title} onPick={onPick} markers={markers} outlines={outlines} className={className} />;
}

type Loaded = Extract<ReturnType<typeof useCadDrawing>, { status: "ready" }>;

function Ready({ meta, batches, downloadUrl, title, onPick, markers, outlines, className }: Pick<Loaded, "meta" | "batches"> & Pick<CadViewer2DProps, "downloadUrl" | "title" | "onPick" | "markers" | "outlines" | "className">) {
  const [box, setBox] = useState<{ box: CadBox }>(() => ({ box: fitBox(meta) }));
  const [size, setSize] = useState<{ w: number; h: number }>({ w: 0, h: 0 });
  const [visible, setVisible] = useState<boolean[]>(() => meta.layers.map((l) => l.on));
  const [showLayers, setShowLayers] = useState(false);
  const [ready, setReady] = useState(false);

  // The first fit and every later one need the canvas size; the canvas reports it through the wrapper's ref.
  const view: View = useMemo(() => fitView(box.box, size.w || 800, size.h || 600), [box, size]);
  const fitZoom = useMemo(() => fitView(fitBox(meta), size.w || 800, size.h || 600).zoom, [meta, size]);
  const layerColors = useMemo(() => meta.layers.map((l) => l.color), [meta.layers]);
  const swatch = (hex: string) => {
    const [r, g, b] = onWhite(hex);
    return `rgb(${r},${g},${b})`;
  };
  const settled = useCallback(() => setReady(true), []);
  const measure = useCallback((el: HTMLDivElement | null) => {
    if (!el) return;
    const read = () => setSize((s) => (s.w === el.clientWidth && s.h === el.clientHeight ? s : { w: el.clientWidth, h: el.clientHeight }));
    read();
    const ro = new ResizeObserver(read);
    ro.observe(el);
  }, []);

  const jump = (i: number) => {
    setReady(false);
    setBox({ box: i < 0 ? fitBox(meta) : (meta.areas[i] ?? fitBox(meta)) });
  };
  const toggle = (i: number) => setVisible((v) => v.map((on, k) => (k === i ? !on : on)));
  const counts = meta.layers.map((l) => l.entityCount);

  return (
    <div className="relative">
      <div ref={measure} role="img" aria-label={title} data-testid="cad-viewer" data-ready={ready ? "true" : "false"} className={cn("w-full overflow-hidden rounded-lg border border-line bg-white", className ?? "h-[70vh]")}>
        <Canvas orthographic frameloop="demand" dpr={[1, 2]} gl={{ antialias: true, preserveDrawingBuffer: true }} camera={{ position: [0, 0, 10], zoom: 1, near: 0.1, far: 100 }}>
          <color attach="background" args={["#ffffff"]} />
          <CadLayers batches={batches} visible={visible} />
          <CadTexts texts={meta.texts} visible={visible} layerColors={layerColors} />
          <PickLayer onPick={onPick} markers={markers} outlines={outlines} />
          <CadControls view={view} fitZoom={fitZoom} onSettled={settled} />
        </Canvas>
      </div>
      <div className="absolute right-3 top-3 flex flex-wrap justify-end gap-2">
        {meta.areas.length > 1 && (
          <select aria-label="Go to an area of the drawing" className="h-8 rounded-lg border border-line bg-white px-2 text-[0.8125rem]" defaultValue="" onChange={(e) => jump(e.target.value === "" ? -1 : Number(e.target.value))}>
            <option value="">All areas</option>
            {meta.areas.map((_, i) => (
              <option key={i} value={i}>{`Area ${i + 1}`}</option>
            ))}
          </select>
        )}
        <Button size="sm" onClick={() => jump(-1)} aria-label="Fit the drawing to the view">
          <Maximize className="size-4" /> Fit
        </Button>
        {meta.layers.length > 1 && (
          <Button size="sm" aria-expanded={showLayers} onClick={() => setShowLayers(!showLayers)}>
            <Layers className="size-4" /> Layers ({meta.layers.length})
          </Button>
        )}
      </div>
      {showLayers && (
        <div className="absolute right-3 top-14 w-60 rounded-lg border border-line bg-white p-2 text-sm shadow-lg">
          <div className="mb-1 flex gap-1 text-[0.75rem]">
            <button className="rounded px-1.5 py-0.5 text-brand-600 hover:bg-brand-50" onClick={() => setVisible(meta.layers.map(() => true))}>
              All on
            </button>
            <button className="rounded px-1.5 py-0.5 text-brand-600 hover:bg-brand-50" onClick={() => setVisible(meta.layers.map(() => false))}>
              All off
            </button>
          </div>
          <ul aria-label="Layers" className="max-h-64 space-y-1 overflow-auto">
            {meta.layers.map((l, i) =>
              counts[i] ? (
                <li key={l.name}>
                  <label className="flex items-center gap-2">
                    <input type="checkbox" checked={visible[i] ?? false} onChange={() => toggle(i)} className="size-4 accent-brand-600" />
                    <span className="size-3 shrink-0 rounded-sm border border-line" style={{ background: swatch(l.color) }} />
                    <span className="truncate">{l.name}</span>
                  </label>
                </li>
              ) : null,
            )}
          </ul>
        </div>
      )}
      <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-[0.8125rem] text-muted">
        {meta.units.unitName ? <span>Units: {meta.units.unitName}</span> : null}
        {meta.warnings.map((w) => (
          <span key={w}>{w}</span>
        ))}
        <a href={downloadUrl} className="ml-auto inline-flex items-center gap-1 text-brand-600 hover:underline">
          <Download className="size-3.5" /> Download the file
        </a>
      </div>
    </div>
  );
}
