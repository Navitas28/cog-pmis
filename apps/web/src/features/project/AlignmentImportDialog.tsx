import { useMutation, useQueryClient } from "@tanstack/react-query";
import { ALIGNMENT_LENGTH_TOLERANCE, formatChainage } from "@pmis/shared";
import type { Feature, FeatureCollection } from "geojson";
import { FileUp, Repeat2 } from "lucide-react";
import type { GeoJSONSource, Map as MapLibre } from "maplibre-gl";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { boundsOf, formatLength } from "@/components/map/geo";
import MapView from "@/components/map/MapView";
import { Modal, useToast } from "@/components/overlay";
import { Badge, Button, Select } from "@/components/ui";
import { api } from "@/lib/api";
import { cn } from "@/lib/cn";
import { type FileLine, GEO_FILE_ACCEPT, joinLines, linesFromFile } from "@/lib/geo-files";
import { inSentence, useLabels } from "@/lib/labels";

interface Spatial {
  alignment: { startChainage: number; endChainage: number; geometry: unknown } | null;
}

const EMPTY: FeatureCollection = { type: "FeatureCollection", features: [] };
const JOINED = "__joined";

/**
 * Imports a road centreline from KML, KMZ, GPX or GeoJSON (ADR 0009). The line is previewed with its start and end;
 * it can be reversed when the file runs from the far end, and must match the chainage length within the tolerance.
 */
export default function AlignmentImportDialog({ projectId, startChainage, endChainage, onClose }: { projectId: string; startChainage: number; endChainage: number; onClose: () => void }) {
  const L = useLabels();
  const qc = useQueryClient();
  const toast = useToast();
  const input = useRef<HTMLInputElement>(null);
  const [fileName, setFileName] = useState<string | null>(null);
  const [lines, setLines] = useState<FileLine[]>([]);
  const [pick, setPick] = useState<string>("0");
  const [reverse, setReverse] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [map, setMap] = useState<MapLibre | null>(null);

  const line = useMemo(() => (pick === JOINED ? joinLines(lines) : lines[Number(pick)]) ?? null, [lines, pick]);
  const coords = useMemo(() => (line ? (reverse ? [...line.coords].reverse() : line.coords) : []), [line, reverse]);
  const chainageLength = endChainage - startChainage;
  const off = line ? (line.lengthM - chainageLength) / chainageLength : 0;
  const fits = Math.abs(off) <= ALIGNMENT_LENGTH_TOLERANCE;

  const read = async (file: File) => {
    setError(null);
    setFileName(file.name);
    try {
      const found = await linesFromFile(file);
      setLines(found);
      // Preselect the line closest to the chainage length.
      const best = found.reduce((b, l, i) => (Math.abs(l.lengthM - chainageLength) < Math.abs(found[b]!.lengthM - chainageLength) ? i : b), 0);
      setPick(String(best));
      setReverse(false);
    } catch (e) {
      setLines([]);
      setError((e as Error).message);
    }
  };

  const onReady = useCallback((m: MapLibre) => {
    m.addSource("pmis-preview", { type: "geojson", data: EMPTY });
    m.addLayer({
      id: "pmis-preview-casing",
      type: "line",
      source: "pmis-preview",
      filter: ["==", ["geometry-type"], "LineString"],
      paint: { "line-color": "#ffffff", "line-width": 8 },
      layout: { "line-cap": "round", "line-join": "round" },
    });
    m.addLayer({
      id: "pmis-preview-line",
      type: "line",
      source: "pmis-preview",
      filter: ["==", ["geometry-type"], "LineString"],
      paint: { "line-color": "#5b50e8", "line-width": 4 },
      layout: { "line-cap": "round", "line-join": "round" },
    });
    m.addLayer({
      id: "pmis-preview-ends",
      type: "circle",
      source: "pmis-preview",
      filter: ["==", ["geometry-type"], "Point"],
      paint: { "circle-radius": 8, "circle-color": ["match", ["get", "end"], "start", "#15803d", "#c0362c"], "circle-stroke-color": "#ffffff", "circle-stroke-width": 2.5 },
    });
    m.addLayer({
      id: "pmis-preview-labels",
      type: "symbol",
      source: "pmis-preview",
      filter: ["==", ["geometry-type"], "Point"],
      layout: { "text-field": ["get", "label"], "text-font": ["Noto Sans Bold"], "text-size": 12, "text-offset": [0, -1.5], "text-allow-overlap": true },
      paint: { "text-color": "#1e293b", "text-halo-color": "#ffffff", "text-halo-width": 2 },
    });
    setMap(m);
  }, []);

  useEffect(() => {
    if (!map) return;
    const features: Feature[] = [];
    if (coords.length >= 2) {
      features.push({ type: "Feature", properties: {}, geometry: { type: "LineString", coordinates: coords } });
      features.push({ type: "Feature", properties: { end: "start", label: `Start ${formatChainage(startChainage)}` }, geometry: { type: "Point", coordinates: coords[0]! } });
      features.push({ type: "Feature", properties: { end: "end", label: `End ${formatChainage(endChainage)}` }, geometry: { type: "Point", coordinates: coords[coords.length - 1]! } });
      const b = boundsOf(coords)!;
      map.fitBounds(b, { padding: 56, maxZoom: 16, duration: 500 });
    }
    (map.getSource("pmis-preview") as GeoJSONSource).setData({ type: "FeatureCollection", features });
  }, [map, coords, startChainage, endChainage]);

  const save = useMutation({
    mutationFn: () => api.put<Spatial>(`/projects/${projectId}/spatial/alignment`, { geometry: { type: "LineString", coordinates: line!.coords }, reverse }),
    onSuccess: async () => {
      toast("ok", `Alignment saved: ${formatLength(line!.lengthM)}`);
      await Promise.all(["spatial", "linear-map", "projects", "portfolio"].map((k) => qc.invalidateQueries({ queryKey: [k] })));
      onClose();
    },
    onError: (e) => setError(e.message),
  });

  return (
    <Modal
      open
      onClose={onClose}
      size="xl"
      title="Import alignment"
      subtitle={`The road centreline from ${formatChainage(startChainage)} to ${formatChainage(endChainage)}. ${L("chainage")} is measured along it in proportion.`}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" disabled={!line || !fits} loading={save.isPending} onClick={() => save.mutate()}>
            Save alignment
          </Button>
        </>
      }
    >
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-[18rem_1fr]">
        <div className="space-y-4">
          <input
            ref={input}
            type="file"
            accept={GEO_FILE_ACCEPT}
            className="hidden"
            aria-label="Alignment file"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) void read(f);
              e.target.value = "";
            }}
          />
          <button
            type="button"
            onClick={() => input.current?.click()}
            className="flex w-full cursor-pointer flex-col items-center gap-1.5 rounded-xl border border-dashed border-slate-300 px-4 py-6 text-center text-sm text-muted hover:border-brand-500 hover:bg-brand-50 hover:text-brand-700"
          >
            <FileUp className="size-6" />
            <span className="font-medium text-ink">{fileName ?? "Choose a file"}</span>
            <span className="text-[0.8125rem]">KML, KMZ, GPX or GeoJSON, for example exported from Google Earth or a GPS survey</span>
          </button>

          {lines.length > 1 && (
            <label className="block">
              <span className="mb-1.5 block text-sm font-medium">Line</span>
              <Select value={pick} onChange={(e) => setPick(e.target.value)} aria-label="Line">
                {lines.map((l, i) => (
                  <option key={i} value={String(i)}>
                    {l.name} ({formatLength(l.lengthM)})
                  </option>
                ))}
                <option value={JOINED}>All lines joined ({formatLength(joinLines(lines).lengthM)})</option>
              </Select>
            </label>
          )}

          {line && (
            <div className="space-y-3 rounded-xl border border-line p-4 text-sm">
              <div className="flex justify-between">
                <span className="text-muted">Line length</span>
                <span className="font-medium tabular-nums">{formatLength(line.lengthM)}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-muted">{L("chainage")} length</span>
                <span className="font-medium tabular-nums">{formatLength(chainageLength)}</span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-muted">Difference</span>
                <Badge tone={fits ? "ok" : "bad"}>
                  {off >= 0 ? "+" : ""}
                  {(off * 100).toFixed(1)}%
                </Badge>
              </div>
              {!fits && (
                <p className={cn("text-[0.8125rem] text-bad")}>
                  The line must be within {ALIGNMENT_LENGTH_TOLERANCE * 100}% of the {inSentence(L("chainage"))} length, or every {inSentence(L("stretch"))} would land in the wrong place. Check that the file holds the
                  whole centreline and nothing else.
                </p>
              )}
              <p className="text-[0.8125rem] text-muted">{line.coords.length.toLocaleString("en-IN")} points</p>
              <Button size="sm" onClick={() => setReverse(!reverse)} aria-pressed={reverse}>
                <Repeat2 className="size-4" /> {reverse ? "Direction reversed" : "Reverse direction"}
              </Button>
              <p className="text-[0.8125rem] text-muted">Green is {formatChainage(startChainage)}. Reverse if the file was drawn from the far end.</p>
            </div>
          )}
          {error && <p className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">{error}</p>}
        </div>
        <MapView onReady={onReady} className="h-[28rem]" label="Alignment preview" />
      </div>
    </Modal>
  );
}
