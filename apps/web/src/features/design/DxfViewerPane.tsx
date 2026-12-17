import { Layers, Maximize } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { DxfViewer, type LayerInfo } from "dxf-viewer";
import { Button } from "@/components/ui";

const FONTS = ["/fonts/Roboto-Regular.ttf"];

/**
 * A DXF drawing drawn in the browser (ADR 0036): drag to pan, scroll to zoom, a button to fit it again, and the layers
 * can be switched off. Loaded on demand, since the viewer brings its own 3D library. The page gives it a new key for each version, so it starts fresh.
 */
export default function DxfViewerPane({
  url,
  title,
  dwg = false,
}: {
  url: string;
  title: string;
  /** The file is a DWG: it is turned into DXF first. */ dwg?: boolean;
}) {
  const box = useRef<HTMLDivElement>(null);
  const viewer = useRef<DxfViewer | null>(null);
  const [state, setState] = useState<"loading" | "ready" | "failed">("loading");
  const [progress, setProgress] = useState("");
  const [layers, setLayers] = useState<LayerInfo[]>([]);
  const [showLayers, setShowLayers] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    if (!box.current) return;
    let cancelled = false;
    let v: DxfViewer;
    try {
      v = new DxfViewer(box.current, {
        autoResize: true,
        clearAlpha: 1,
        antialias: true,
        colorCorrection: true,
        blackWhiteInversion: true,
      });
      v.SetClearColor("#ffffff");
    } catch {
      // No WebGL: say so once this effect has finished.
      void Promise.resolve().then(() => !cancelled && setState("failed"));
      return;
    }
    viewer.current = v;
    v.Subscribe("message", (e: { message: string; level: string }) => {
      if (e.level !== "info") setNotice(e.message);
    });
    let converted: string | null = null;
    const source = dwg
      ? import("./dwg-to-dxf").then(({ dwgToDxfUrl }) => {
          setProgress("Converting the drawing");
          return dwgToDxfUrl(url).then((u) => (converted = u));
        })
      : Promise.resolve(url);
    source
      .then((loadUrl) =>
        v.Load({
          url: loadUrl,
          fonts: FONTS,
          workerFactory: () =>
            new Worker(new URL("./dxf-worker.ts", import.meta.url), {
              type: "module",
            }),
          progressCbk: (phase, done, total) =>
            setProgress(
              phase === "fetch" && total
                ? `Loading ${Math.round((done / total) * 100)}%`
                : phase === "parse"
                  ? "Reading the drawing"
                  : "Preparing",
            ),
        }),
      )
      .then(
        () => {
          if (cancelled) return;
          setLayers([...v.GetLayers(true)]);
          setState("ready");
        },
        () => !cancelled && setState("failed"),
      );
    return () => {
      cancelled = true;
      if (converted) URL.revokeObjectURL(converted);
      viewer.current = null;
      try {
        v.Destroy();
      } catch {
        // Already gone: the load had failed before anything was drawn.
      }
    };
  }, [url, dwg]);

  const fit = () => {
    const b = viewer.current?.GetBounds();
    const o = viewer.current?.GetOrigin();
    if (b && o)
      viewer.current!.FitView(
        b.minX - o.x,
        b.maxX - o.x,
        b.minY - o.y,
        b.maxY - o.y,
      );
  };
  const toggle = (l: LayerInfo) => {
    viewer.current?.ShowLayer(l.name, !l.visible);
    setLayers((all) =>
      all.map((x) => (x.name === l.name ? { ...x, visible: !x.visible } : x)),
    );
  };

  return (
    <div className="relative">
      <div
        ref={box}
        role="img"
        aria-label={title}
        className="h-[70vh] w-full overflow-hidden rounded-lg border border-line bg-white"
      />
      {state === "loading" && (
        <p className="absolute inset-0 grid place-items-center text-sm text-muted">
          {progress || "Loading"}
        </p>
      )}
      {state === "failed" && (
        <p
          role="alert"
          className="absolute inset-0 grid place-items-center px-6 text-center text-sm text-bad"
        >
          This drawing could not be shown. Download it and open it in a CAD app.
        </p>
      )}
      {state === "ready" && (
        <>
          <div className="absolute right-3 top-3 flex gap-2">
            <Button
              size="sm"
              onClick={fit}
              aria-label="Fit the drawing to the view"
            >
              <Maximize className="size-4" /> Fit
            </Button>
            {layers.length > 1 && (
              <Button
                size="sm"
                aria-expanded={showLayers}
                onClick={() => setShowLayers(!showLayers)}
              >
                <Layers className="size-4" /> Layers ({layers.length})
              </Button>
            )}
          </div>
          {showLayers && (
            <ul
              aria-label="Layers"
              className="absolute right-3 top-14 max-h-64 w-56 space-y-1 overflow-auto rounded-lg border border-line bg-white p-2 text-sm shadow-lg"
            >
              {layers.map((l) => (
                <li key={l.name}>
                  <label className="flex items-center gap-2">
                    <input
                      type="checkbox"
                      checked={l.visible}
                      onChange={() => toggle(l)}
                      className="size-4 accent-brand-600"
                    />
                    <span
                      className="size-3 shrink-0 rounded-sm border border-line"
                      style={{
                        background: `#${l.color.toString(16).padStart(6, "0")}`,
                      }}
                    />
                    <span className="truncate">{l.displayName}</span>
                  </label>
                </li>
              ))}
            </ul>
          )}
          {notice && (
            <p className="mt-2 text-[0.8125rem] text-muted">{notice}</p>
          )}
        </>
      )}
    </div>
  );
}
