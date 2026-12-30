import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { decimal, formatChainageRange, getPack, parseChainage, type RangeAction, SIDES, type Side } from "@pmis/shared";
import { type FormEvent, useMemo, useState } from "react";
import { PhotoPicker } from "@/components/media/PhotoPicker";
import { Drawer, useToast } from "@/components/overlay";
import { Button, EmptyState, Field, Input, PageLoading, ProgressBar, Segmented, Select, TreeSelect } from "@/components/ui";
import { api, dataGapConflictOf } from "@/lib/api";
import { cn } from "@/lib/cn";
import { formatQty, todayIso } from "@/lib/format";
import { inSentence, useLabels } from "@/lib/labels";
import type { AllocationRow, LocationRow } from "@/lib/types";
import { uploadPhotos } from "@/lib/uploads";
import { spaceKeys } from "@/features/space/hooks/useSpace";
import { goesPast, lineage, placesWithWork } from "./rangePlaces";

const isLinear = (a: AllocationRow) => a.fromChainage !== null && a.toChainage !== null && Number(a.toChainage) > Number(a.fromChainage);

type Created = { entries: { id: string }[] };

/** What is wrong with a typed quantity, by the rules the API refuses it with; null when it can be saved. */
function quantityProblem(a: AllocationRow, typed: string | undefined): string | null {
  if (!typed) return null;
  const q = Number(typed);
  if (Number.isNaN(q)) return "Type a number";
  const done = decimal.norm(a.doneQuantity);
  const left = Number(decimal.sub(decimal.norm(a.quantity), done));
  const unit = a.unit ? ` ${a.unit}` : "";
  if (q > 0 && q > left) return left > 0 ? `Only ${formatQty(left, 4)}${unit} is left to report` : "Complete: nothing is left to report";
  if (q < 0 && -q > Number(done)) return `Only ${formatQty(done, 4)}${unit} is reported, so no more than that can be taken off`;
  return null;
}

/**
 * Records a progress update (domain model 12.2): quantity done per allocation at a location,
 * or, for linear work, a chainage range for one item and layer. Photos attach to every entry of the update.
 */
export function RecordProgressDrawer({ projectId, vertical, initialLocationId, onClose }: { projectId: string; vertical: "building" | "road"; initialLocationId: string | null; onClose: () => void }) {
  const L = useLabels();
  const toast = useToast();
  const qc = useQueryClient();
  const pack = getPack(vertical);
  const locations = useQuery({ queryKey: ["locations", projectId], queryFn: () => api.get<LocationRow[]>(`/projects/${projectId}/locations`) });
  const allocations = useQuery({ queryKey: ["allocations", projectId], queryFn: () => api.get<AllocationRow[]>(`/projects/${projectId}/allocations`) });
  const [rangePlace, setRangePlace] = useState<string | null>(null);
  /** Locations with linear work at or below them: chainage may start again in each, so a range names one. */
  const linearPlaces = useMemo(() => placesWithWork(locations.data ?? [], (allocations.data ?? []).filter(isLinear)), [allocations.data, locations.data]);
  const tops = linearPlaces.filter((l) => !l.parentId);
  const startPlace = linearPlaces.find((l) => l.id === initialLocationId) ?? (tops.length === 1 ? tops[0] : undefined);
  const rangeLocationId = rangePlace ?? startPlace?.id ?? "";
  const linearWork = useMemo(() => {
    const up = lineage(locations.data ?? []);
    const inPlace = (id: string) => !rangeLocationId || up(id).includes(rangeLocationId);
    const m = new Map<string, { boqItemId: string; layer: string | null; itemCode: string; itemName: string; unit: string | null }>();
    for (const a of allocations.data ?? []) if (isLinear(a) && inPlace(a.locationNodeId)) m.set(`${a.boqItemId}|${a.layer ?? ""}`, { boqItemId: a.boqItemId, layer: a.layer, itemCode: a.itemCode, itemName: a.itemName, unit: a.unit });
    return [...m.entries()];
  }, [allocations.data, locations.data, rangeLocationId]);
  const [mode, setMode] = useState<"location" | "range">(pack.nodeTypes.some((t) => t.linear) && !initialLocationId ? "range" : "location");
  const [workDate, setWorkDate] = useState(todayIso());
  const [note, setNote] = useState("");
  const [photos, setPhotos] = useState<File[]>([]);
  const [uploaded, setUploaded] = useState<number | null>(null);
  const [locationId, setLocationId] = useState<string>(initialLocationId ?? "");
  const [rows, setRows] = useState<Record<string, string>>({});
  const [work, setWork] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [side, setSide] = useState<Side>("both");
  const [action, setAction] = useState<RangeAction>("add");
  const [error, setError] = useState<string | null>(null);

  /** Only locations with work under them can take progress. */
  const withWork = useMemo(() => placesWithWork(locations.data ?? [], allocations.data ?? []), [allocations.data, locations.data]);
  /** "Floor 2" exists under every tower: add the parent's name when a name is not unique. */
  const parentNameIfAmbiguous = (l: LocationRow) => {
    const all = locations.data ?? [];
    if (all.filter((x) => x.name === l.name).length < 2) return "";
    const parent = all.find((x) => x.id === l.parentId);
    return parent ? ` (${parent.name})` : "";
  };
  const here = useMemo(() => (allocations.data ?? []).filter((a) => a.locationNodeId === locationId), [allocations.data, locationId]);

  const record = useMutation({
    mutationFn: async () => {
      let created: Created;
      if (mode === "range") {
        const w = linearWork.find(([k]) => k === work)?.[1];
        if (!w) throw new Error("Choose the work");
        let f: number;
        let t: number;
        try {
          f = parseChainage(from);
          t = parseChainage(to);
        } catch {
          throw new Error(`Write ${inSentence(L("chainage"))} like 2+350 or in metres`);
        }
        if (t <= f) throw new Error(`End ${inSentence(L("chainage"))} must be after the start`);
        // The part outside the location would be left out without a word, so the range is not sent.
        const place = linearPlaces.find((l) => l.id === rangeLocationId);
        if (place && goesPast(place, f, t)) {
          throw new Error(`The range goes past ${place.name} (${formatChainageRange(Number(place.fromChainage), Number(place.toChainage))}). Change the range or choose another ${inSentence(L("location"))}.`);
        }
        created = await api.post<Created>(`/projects/${projectId}/progress-entries`, { mode: "range", workDate, note: note || undefined, boqItemId: w.boqItemId, layer: w.layer, locationNodeId: rangeLocationId || undefined, fromChainage: f, toChainage: t, side, action });
      } else {
        const entries = here.flatMap((a) => (rows[a.id] && Number(rows[a.id]) !== 0 ? [{ allocationId: a.id, quantity: Number(rows[a.id]) }] : []));
        if (!entries.length) throw new Error("Enter a quantity for at least one item");
        if (entries.some((e) => Number.isNaN(e.quantity))) throw new Error("Quantities must be numbers");
        created = await api.post<Created>(`/projects/${projectId}/progress-entries`, { mode: "allocations", workDate, note: note || undefined, entries });
      }
      // The update is saved first; photos follow. A failed photo never loses the update, it is reported instead.
      let photoErrors: string[] = [];
      let photosSaved = 0;
      if (photos.length && created.entries.length) {
        setUploaded(0);
        try {
          const r = await uploadPhotos(projectId, "progress_entry", created.entries.map((e) => e.id), photos, setUploaded);
          photoErrors = r.errors;
          photosSaved = r.ready;
        } catch (e) {
          photoErrors = [(e as Error).message];
        }
      }
      return { ...created, photosSaved, photoErrors };
    },
    onSuccess: async (r) => {
      const photoNote = r.photosSaved ? `, ${r.photosSaved} photo${r.photosSaved > 1 ? "s" : ""}` : "";
      toast("ok", `${L("progress_entry")} saved: ${r.entries.length} ${r.entries.length === 1 ? "entry" : "entries"}${photoNote}`);
      if (r.photoErrors.length) toast("error", `Some photos were not saved. ${r.photoErrors.join(". ")}`);
      await Promise.all(["progress-locations", "progress-entries", "curve", "activities", "allocations", "boq", "linear-map", "item-position", "measurements"].map((k) => qc.invalidateQueries({ queryKey: [k, projectId] })));
      // The 3D space replays the same entries (model, timeline and node summaries).
      await Promise.all([spaceKeys.model(projectId), spaceKeys.timeline(projectId), spaceKeys.nodes(projectId)].map((queryKey) => qc.invalidateQueries({ queryKey })));
      await qc.invalidateQueries({ queryKey: ["projects"] });
      onClose();
    },
    // A refusal for data gaps shows its gaps with fix links (GapConflictDialog), not here.
    onError: (e) => setError(dataGapConflictOf(e) ? null : e.message),
    onSettled: () => setUploaded(null),
  });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    record.mutate();
  };
  const loading = locations.isLoading || allocations.isLoading;
  const removing = mode === "range" && action === "remove";
  const wrong = mode === "location" && here.some((a) => quantityProblem(a, rows[a.id]));
  const needsReason = removing || (mode === "location" && Object.values(rows).some((q) => Number(q) < 0));

  return (
    <Drawer
      open
      onClose={onClose}
      title={`Record ${inSentence(L("progress_entry"))}`}
      subtitle="Each update is added to the history; nothing is overwritten."
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" type="submit" form="record-progress" loading={record.isPending} disabled={wrong}>
            {uploaded !== null ? `Uploading photos ${Math.round(uploaded * 100)}%` : "Save"}
          </Button>
        </>
      }
    >
      {loading ? (
        <PageLoading />
      ) : !allocations.data?.length ? (
        <EmptyState title="No work to report on yet" body={`Assign ${L("boq_item", "many")} to ${inSentence(L("location", "many"))} first.`} />
      ) : (
        <form id="record-progress" onSubmit={submit} className="space-y-5">
          {linearPlaces.length > 0 && (
            <Segmented
              value={mode}
              onChange={setMode}
              options={[
                { value: "range", label: `${L("chainage")} range` },
                { value: "location", label: `By ${inSentence(L("location"))}` },
              ]}
            />
          )}
          <Field label="Date of work">
            <Input type="date" value={workDate} max={todayIso()} onChange={(e) => setWorkDate(e.target.value)} required />
          </Field>

          {mode === "range" ? (
            <>
              <Field label={L("location")} hint="The range is recorded only here and below">
                <TreeSelect
                  value={rangeLocationId}
                  onChange={(id) => {
                    setRangePlace(id);
                    setWork("");
                  }}
                  required
                  options={linearPlaces.map((l) => ({ value: l.id, label: `${l.name}${parentNameIfAmbiguous(l)}`, depth: l.depth }))}
                >
                  <option value="">Choose</option>
                </TreeSelect>
              </Field>
              <Field label="Work" hint={`${L("layer")} and ${L("boq_item")} laid along the ${inSentence(L("chainage"))}`}>
                <Select value={work} onChange={(e) => setWork(e.target.value)} required>
                  <option value="">Choose</option>
                  {linearWork.map(([k, w]) => (
                    <option key={k} value={k}>
                      {w.layer ? `${L(w.layer)}: ` : ""}
                      {w.itemCode} {w.itemName}
                    </option>
                  ))}
                </Select>
              </Field>
              <div className="grid grid-cols-2 gap-4">
                <Field label={`From ${inSentence(L("chainage"))}`} hint="For example 2+350">
                  <Input value={from} onChange={(e) => setFrom(e.target.value)} placeholder="0+000" required inputMode="decimal" />
                </Field>
                <Field label={`To ${inSentence(L("chainage"))}`}>
                  <Input value={to} onChange={(e) => setTo(e.target.value)} placeholder="0+500" required inputMode="decimal" />
                </Field>
              </div>
              <div className="grid grid-cols-2 gap-4">
                <Field label="Side">
                  <Select value={side} onChange={(e) => setSide(e.target.value as Side)}>
                    {SIDES.map((s) => (
                      <option key={s} value={s}>
                        {L(s)}
                      </option>
                    ))}
                  </Select>
                </Field>
                <Field label="Change">
                  <Select value={action} onChange={(e) => setAction(e.target.value as RangeAction)}>
                    <option value="add">Done</option>
                    <option value="remove">Remove (correction)</option>
                  </Select>
                </Field>
              </div>
              <p className="text-[0.8125rem] text-muted">
                {removing
                  ? `The range is taken out of the done work on the ${inSentence(L("location", "many"))} it crosses, and their quantity goes down by its share. Earlier entries stay in the history.`
                  : `The range is split over the ${inSentence(L("location", "many"))} it crosses. Stretches already reported are not counted again.`}
              </p>
            </>
          ) : (
            <>
              <Field label={L("location")}>
                <TreeSelect
                  value={locationId}
                  onChange={(id) => {
                    setLocationId(id);
                    setRows({});
                  }}
                  required
                  options={withWork.map((l) => ({ value: l.id, label: `${l.name}${parentNameIfAmbiguous(l)}`, depth: l.depth }))}
                >
                  <option value="">Choose</option>
                </TreeSelect>
              </Field>
              {locationId && here.length === 0 && <p className="text-sm text-muted">No work is placed directly here. Choose a {inSentence(L("location"))} further down.</p>}
              <ul className="space-y-3">
                {here.map((a) => {
                  const pct = Number(a.quantity) > 0 ? (Number(a.doneQuantity) / Number(a.quantity)) * 100 : 0;
                  const left = decimal.sub(decimal.norm(a.quantity), decimal.norm(a.doneQuantity));
                  return (
                    <li key={a.id} className="rounded-xl border border-line p-4" aria-label={`${a.itemCode} ${a.itemName}`}>
                      <div className="flex items-start justify-between gap-3">
                        <p className="min-w-0 text-sm font-medium">
                          {a.itemCode} {a.itemName}
                          {a.layer && <span className="text-muted"> · {L(a.layer)}</span>}
                        </p>
                        <span className="tabular whitespace-nowrap text-[0.8125rem] text-muted">
                          {formatQty(a.doneQuantity)} / {formatQty(a.quantity)} {a.unit}
                        </span>
                      </div>
                      <ProgressBar value={pct} className="mt-2" />
                      <Field label={`Quantity done${a.unit ? ` (${a.unit})` : ""}`} className="mt-3" error={quantityProblem(a, rows[a.id]) ?? undefined} hint={decimal.cmp(left, "0") > 0 ? `${formatQty(left, 4)} left to report` : "Complete. Only a correction can be recorded."}>
                        <Input type="number" step="any" value={rows[a.id] ?? ""} onChange={(e) => setRows((m) => ({ ...m, [a.id]: e.target.value }))} aria-label={`Quantity done for ${a.itemCode}`} />
                      </Field>
                    </li>
                  );
                })}
              </ul>
            </>
          )}

          <Field
            label={needsReason ? "Reason for the correction *" : "Note"}
            hint={removing ? "Removing a range corrects earlier progress and needs a reason." : needsReason ? "A negative quantity corrects earlier progress and needs a reason." : undefined}
          >
            <textarea
              value={note}
              onChange={(e) => setNote(e.target.value)}
              rows={2}
              maxLength={2000}
              required={needsReason}
              className="w-full rounded-lg border border-line bg-white px-3 py-2 text-[0.9375rem] focus:border-brand-500 focus:outline-none focus:ring-3 focus:ring-brand-100"
            />
          </Field>

          <div>
            <p className="mb-1.5 text-sm font-medium">Photos</p>
            <PhotoPicker files={photos} onChange={setPhotos} progress={uploaded} showLimits size="lg" />
            <p className="mt-1 text-[0.8125rem] text-muted">Time and location are read from the photo.</p>
          </div>

          {error && <p className={cn("rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800")}>{error}</p>}
        </form>
      )}
    </Drawer>
  );
}
