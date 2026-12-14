import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { categoriesOf, getPack, parseChainage, type RangeAction, SIDES, type Side, stagesFor, type VerticalPack } from "@pmis/shared";
import { Camera, X } from "lucide-react";
import { type FormEvent, useEffect, useMemo, useRef, useState } from "react";
import { Drawer, useToast } from "@/components/overlay";
import { Button, EmptyState, Field, Input, PageLoading, ProgressBar, Segmented, Select, TreeSelect } from "@/components/ui";
import { api, dataGapConflictOf } from "@/lib/api";
import { cn } from "@/lib/cn";
import { formatQty, todayIso } from "@/lib/format";
import { inSentence, useLabels } from "@/lib/labels";
import type { AllocationRow, LocationRow } from "@/lib/types";
import { MAX_PHOTO_BYTES, MAX_PHOTOS_PER_UPLOAD, photoProblem, uploadPhotos } from "@/lib/uploads";
import { spaceKeys } from "@/features/space/hooks/useSpace";

const SIDE_LABEL: Record<Side, string> = { both: "Both sides", lhs: "Left (LHS)", rhs: "Right (RHS)" };
const isLinear = (a: AllocationRow) => a.fromChainage !== null && a.toChainage !== null && Number(a.toChainage) > Number(a.fromChainage);

type Row = { stage: string; quantity: string };
type Created = { entries: { id: string }[] };

/** Cumulative stage weights: the stage reached is the last one whose cumulative share is done. */
function stageState(pack: VerticalPack, a: AllocationRow) {
  const stages = stagesFor(pack, a.category);
  const done = Number(a.quantity) > 0 ? Number(a.doneQuantity) / Number(a.quantity) : 0;
  let acc = 0;
  const withCum = stages.map((s) => ({ ...s, cum: (acc += s.weight) }));
  const reached = [...withCum].reverse().find((s) => s.cum <= done + 1e-6) ?? null;
  return { stages: withCum, reached, next: withCum.filter((s) => s.cum > done + 1e-6) };
}

/**
 * Records a progress update (domain model 12.2): stage reached or quantity done per allocation at a location,
 * or, for linear work, a chainage range for one item and layer. Photos attach to every entry of the update.
 */
export function RecordProgressDrawer({ projectId, vertical, initialLocationId, onClose }: { projectId: string; vertical: "building" | "road"; initialLocationId: string | null; onClose: () => void }) {
  const L = useLabels();
  const toast = useToast();
  const qc = useQueryClient();
  const pack = getPack(vertical);
  const locations = useQuery({ queryKey: ["locations", projectId], queryFn: () => api.get<LocationRow[]>(`/projects/${projectId}/locations`) });
  const allocations = useQuery({ queryKey: ["allocations", projectId], queryFn: () => api.get<AllocationRow[]>(`/projects/${projectId}/allocations`) });
  const linearWork = useMemo(() => {
    const m = new Map<string, { boqItemId: string; layer: string | null; itemCode: string; itemName: string; unit: string | null }>();
    for (const a of allocations.data ?? []) if (isLinear(a)) m.set(`${a.boqItemId}|${a.layer ?? ""}`, { boqItemId: a.boqItemId, layer: a.layer, itemCode: a.itemCode, itemName: a.itemName, unit: a.unit });
    return [...m.entries()];
  }, [allocations.data]);
  const [mode, setMode] = useState<"location" | "range">(pack.nodeTypes.some((t) => t.linear) && !initialLocationId ? "range" : "location");
  const [workDate, setWorkDate] = useState(todayIso());
  const [note, setNote] = useState("");
  const [photos, setPhotos] = useState<{ file: File; preview: string }[]>([]);
  const [uploaded, setUploaded] = useState<number | null>(null);
  const photoInput = useRef<HTMLInputElement>(null);
  // Free the local preview images when the drawer closes.
  const previews = useRef(photos);
  useEffect(() => {
    previews.current = photos;
  }, [photos]);
  useEffect(() => () => previews.current.forEach((p) => URL.revokeObjectURL(p.preview)), []);
  const [locationId, setLocationId] = useState<string>(initialLocationId ?? "");
  const [rows, setRows] = useState<Record<string, Row>>({});
  const [work, setWork] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [side, setSide] = useState<Side>("both");
  const [action, setAction] = useState<RangeAction>("add");
  const [error, setError] = useState<string | null>(null);

  const withWork = useMemo(() => {
    // Only locations with work under them can take progress.
    const ids = new Set((allocations.data ?? []).map((a) => a.locationNodeId));
    const byId = new Map((locations.data ?? []).map((l) => [l.id, l]));
    const keep = new Set<string>();
    for (const id of ids) for (let n = byId.get(id); n && !keep.has(n.id); n = n.parentId ? byId.get(n.parentId) : undefined) keep.add(n.id);
    return (locations.data ?? []).filter((l) => keep.has(l.id));
  }, [allocations.data, locations.data]);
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
        created = await api.post<Created>(`/projects/${projectId}/progress-entries`, { mode: "range", workDate, note: note || undefined, boqItemId: w.boqItemId, layer: w.layer, fromChainage: f, toChainage: t, side, action });
      } else {
        type EntryInput = { allocationId: string; stage: string } | { allocationId: string; quantity: number };
        const entries = here.flatMap((a): EntryInput[] => {
          const r = rows[a.id];
          if (r?.stage) return [{ allocationId: a.id, stage: r.stage }];
          if (r?.quantity && Number(r.quantity) !== 0) return [{ allocationId: a.id, quantity: Number(r.quantity) }];
          return [];
        });
        if (!entries.length) throw new Error("Enter a stage or a quantity for at least one item");
        if (entries.some((e) => "quantity" in e && Number.isNaN(e.quantity))) throw new Error("Quantities must be numbers");
        created = await api.post<Created>(`/projects/${projectId}/progress-entries`, { mode: "allocations", workDate, note: note || undefined, entries });
      }
      // The update is saved first; photos follow. A failed photo never loses the update, it is reported instead.
      let photoErrors: string[] = [];
      let photosSaved = 0;
      if (photos.length && created.entries.length) {
        setUploaded(0);
        try {
          const r = await uploadPhotos(projectId, "progress_entry", created.entries.map((e) => e.id), photos.map((p) => p.file), setUploaded);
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
      await Promise.all(["progress-locations", "progress-entries", "curve", "activities", "allocations", "boq", "linear-map", "item-position"].map((k) => qc.invalidateQueries({ queryKey: [k, projectId] })));
      // The 3D space replays the same entries (model, timeline and node summaries).
      await Promise.all([spaceKeys.model(projectId), spaceKeys.timeline(projectId), spaceKeys.nodes(projectId)].map((queryKey) => qc.invalidateQueries({ queryKey })));
      await qc.invalidateQueries({ queryKey: ["projects"] });
      onClose();
    },
    // A refusal for data gaps shows its gaps with fix links (GapConflictDialog), not here.
    onError: (e) => setError(dataGapConflictOf(e) ? null : e.message),
    onSettled: () => setUploaded(null),
  });
  const addPhotos = (files: File[]) => {
    const problems = files.map(photoProblem).filter((p): p is string => p !== null);
    if (problems.length) setError(problems.join(". "));
    const ok = files.filter((f) => !photoProblem(f)).slice(0, MAX_PHOTOS_PER_UPLOAD - photos.length);
    setPhotos((list) => [...list, ...ok.map((file) => ({ file, preview: URL.createObjectURL(file) }))]);
  };
  const removePhoto = (i: number) =>
    setPhotos((list) => {
      URL.revokeObjectURL(list[i]!.preview);
      return list.filter((_, n) => n !== i);
    });

  const submit = (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    record.mutate();
  };
  const loading = locations.isLoading || allocations.isLoading;
  const removing = mode === "range" && action === "remove";
  const needsReason = removing || (mode === "location" && Object.values(rows).some((r) => Number(r.quantity) < 0));

  return (
    <Drawer
      open
      onClose={onClose}
      title={`Record ${inSentence(L("progress_entry"))}`}
      subtitle="Each update is added to the history; nothing is overwritten."
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" type="submit" form="record-progress" loading={record.isPending}>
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
          {linearWork.length > 0 && (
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
              <Field label="Work" hint={`${L("layer")} and BOQ item laid along the ${inSentence(L("chainage"))}`}>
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
                        {SIDE_LABEL[s]}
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
                  const st = stageState(pack, a);
                  const r = rows[a.id] ?? { stage: "", quantity: "" };
                  const pct = Number(a.quantity) > 0 ? (Number(a.doneQuantity) / Number(a.quantity)) * 100 : 0;
                  const set = (patch: Partial<Row>) => setRows((m) => ({ ...m, [a.id]: { ...r, ...patch } }));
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
                      <p className="mt-1.5 text-[0.8125rem] text-muted">
                        {L("stage")}: {st.reached ? L(st.reached.key) : L("not_started")}
                        {!a.category && categoriesOf(pack).length > 0 && (
                          <span title={`Set a ${inSentence(L("category"))} on the ${L("boq")} screen to record the ${inSentence(L("stage", "many"))} of its work`}>
                            {" "}
                            · No {inSentence(L("category"))}
                          </span>
                        )}
                      </p>
                      {st.next.length === 0 && Number(a.doneQuantity) >= Number(a.quantity) ? (
                        <p className="mt-2 text-[0.8125rem] font-medium text-ok">Complete</p>
                      ) : (
                      <div className="mt-3 grid grid-cols-2 gap-3">
                        <Field label={`${L("stage")} reached`}>
                          <Select value={r.stage} onChange={(e) => set({ stage: e.target.value, quantity: "" })} disabled={!st.next.length}>
                            <option value="">{st.next.length ? "No change" : "All done"}</option>
                            {st.next.map((s) => (
                              <option key={s.key} value={s.key}>
                                {L(s.key)} ({Math.round(s.cum * 100)}%)
                              </option>
                            ))}
                          </Select>
                        </Field>
                        <Field label={`Or quantity done${a.unit ? ` (${a.unit})` : ""}`}>
                          <Input type="number" step="any" value={r.quantity} onChange={(e) => set({ quantity: e.target.value, stage: "" })} disabled={!!r.stage} aria-label={`Quantity done for ${a.itemCode}`} />
                        </Field>
                      </div>
                      )}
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
            <input
              ref={photoInput}
              type="file"
              accept="image/jpeg,image/png,image/webp"
              capture="environment"
              multiple
              className="hidden"
              aria-label="Add photos"
              onChange={(e) => {
                addPhotos([...(e.target.files ?? [])]);
                e.target.value = "";
              }}
            />
            <div className="flex flex-wrap gap-2">
              {photos.map((p, i) => (
                <div key={p.preview} className="group relative size-20 overflow-hidden rounded-lg border border-line bg-slate-50" title={p.file.name}>
                  <img src={p.preview} alt={p.file.name} className="size-full object-cover" />
                  {uploaded !== null && <div className="absolute inset-x-0 bottom-0 h-1 bg-brand-600 transition-[width]" style={{ width: `${Math.round(uploaded * 100)}%` }} />}
                  {uploaded === null && (
                    <button
                      type="button"
                      className="absolute right-1 top-1 rounded-full bg-slate-900/60 p-0.5 text-white hover:bg-slate-900/80"
                      aria-label={`Remove ${p.file.name}`}
                      onClick={() => removePhoto(i)}
                    >
                      <X className="size-3.5" />
                    </button>
                  )}
                </div>
              ))}
              {photos.length < MAX_PHOTOS_PER_UPLOAD && (
                <button
                  type="button"
                  onClick={() => photoInput.current?.click()}
                  disabled={uploaded !== null}
                  className="flex size-20 cursor-pointer flex-col items-center justify-center gap-1 rounded-lg border border-dashed border-slate-300 text-[0.75rem] text-muted hover:border-brand-500 hover:bg-brand-50 hover:text-brand-700 disabled:cursor-not-allowed"
                >
                  <Camera className="size-5" /> Add photos
                </button>
              )}
            </div>
            <p className="mt-1 text-[0.8125rem] text-muted">
              Up to {MAX_PHOTOS_PER_UPLOAD} photos, JPEG, PNG or WebP, {MAX_PHOTO_BYTES / 1024 / 1024} MB each. Time and location are read from the photo.
            </p>
          </div>

          {error && <p className={cn("rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800")}>{error}</p>}
        </form>
      )}
    </Drawer>
  );
}
