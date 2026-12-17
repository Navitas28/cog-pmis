import type { SnagRaisedFor } from "@pmis/shared";
import { useMutation } from "@tanstack/react-query";
import { type FormEvent, useState } from "react";
import { PhotoPicker } from "@/components/media/PhotoPicker";
import { Modal, useToast } from "@/components/overlay";
import { Button, ErrorNote, Field, Input, Segmented, Select, TreeSelect } from "@/components/ui";
import { api } from "@/lib/api";
import { inSentence, useLabels } from "@/lib/labels";
import { uploadSnagPhotos, useSnagOptions, useSnagRefresh } from "./snag-ui";
import type { SnagDetail } from "./types";

/** Raises a snag with its photos, or changes one (`snag` given). */
export function SnagFormModal({ projectId, snag, onClose, onSaved }: { projectId: string; snag?: SnagDetail; onClose: () => void; onSaved: (s: SnagDetail) => void }) {
  const L = useLabels();
  const toast = useToast();
  const refresh = useSnagRefresh(projectId);
  const options = useSnagOptions(projectId);
  const [title, setTitle] = useState(snag?.title ?? "");
  const [description, setDescription] = useState(snag?.description ?? "");
  const [locationNodeId, setLocation] = useState(snag?.locationNodeId ?? "");
  const [spot, setSpot] = useState(snag?.spot ?? "");
  const [raisedFor, setRaisedFor] = useState<SnagRaisedFor>(snag?.raisedFor ?? "own");
  const [boqItemId, setItem] = useState(snag?.boqItem?.id ?? "");
  const [partyId, setParty] = useState(snag?.party?.id ?? "");
  const [assigneeId, setAssignee] = useState(snag?.assignee?.id ?? "");
  const [dueDate, setDue] = useState(snag?.dueDate ?? "");
  const [photos, setPhotos] = useState<File[]>([]);

  const save = useMutation({
    mutationFn: async () => {
      const body = {
        title: title.trim(),
        description: description.trim() || null,
        locationNodeId,
        spot: spot.trim() || null,
        raisedFor,
        // Kept as it is when the role cannot list the items.
        ...(options.data?.boqItems.length ? { boqItemId: boqItemId || null } : {}),
        partyId: partyId || null,
        assigneeId: assigneeId || null,
        dueDate: dueDate || null,
      };
      if (snag) return { saved: await api.patch<SnagDetail>(`/projects/${projectId}/snags/${snag.id}`, body), errors: [] as string[] };
      const saved = await api.post<SnagDetail>(`/projects/${projectId}/snags`, body);
      // The snag stands even when a photo does not: it can be added again from its screen.
      let errors: string[] = [];
      if (photos.length) errors = await uploadSnagPhotos(projectId, saved.id, "before", photos).then((r) => r.errors, (e: Error) => [e.message]);
      return { saved, errors };
    },
    onSuccess: async ({ saved, errors }) => {
      if (errors.length) toast("error", `${saved.code} is saved, but a photo is not: ${errors.join("; ")}`);
      else toast("ok", `${saved.code} saved`);
      await refresh();
      onSaved(saved);
    },
    onError: (e) => toast("error", e.message),
  });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    save.mutate();
  };
  const o = options.data;

  return (
    <Modal
      open
      size="lg"
      onClose={onClose}
      title={snag ? `Change ${snag.code}` : `Raise ${inSentence(L("snag"))}`}
      subtitle={snag ? undefined : "What is wrong, where, and who has to fix it."}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" type="submit" form="snag-form" loading={save.isPending} disabled={title.trim().length < 3 || !locationNodeId}>
            {snag ? "Save" : `Raise ${inSentence(L("snag"))}`}
          </Button>
        </>
      }
    >
      {options.error && <ErrorNote error={options.error} />}
      <form id="snag-form" className="grid grid-cols-2 gap-4" onSubmit={submit}>
        <Field label="What is wrong" className="col-span-2">
          <Input value={title} maxLength={200} onChange={(e) => setTitle(e.target.value)} placeholder="Cracked tile in the lobby" autoFocus />
        </Field>
        <Field label="Details" className="col-span-2">
          <textarea
            value={description}
            maxLength={4000}
            rows={3}
            onChange={(e) => setDescription(e.target.value)}
            className="w-full rounded-lg border border-line bg-white px-3 py-2 text-[0.9375rem] focus:border-brand-500 focus:outline-none focus:ring-3 focus:ring-brand-100"
          />
        </Field>
        <Field label={L("location")}>
          <TreeSelect value={locationNodeId} onChange={setLocation} options={(o?.locations ?? []).map((l) => ({ value: l.id, label: l.name, depth: l.depth }))}>
            <option value="">Choose</option>
          </TreeSelect>
        </Field>
        <Field label="Exact spot">
          <Input value={spot} maxLength={200} onChange={(e) => setSpot(e.target.value)} />
        </Field>
        <Field label="To be fixed by" hint={`The ${inSentence(L("party"))} responsible`}>
          <Select value={partyId} onChange={(e) => setParty(e.target.value)}>
            <option value="">Not decided</option>
            {o?.parties.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Assignee" hint={`Gets a ${inSentence(L("task"))} to follow it up`}>
          <Select value={assigneeId} onChange={(e) => setAssignee(e.target.value)}>
            <option value="">No one yet</option>
            {o?.people.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Expected date of closure">
          <Input type="date" value={dueDate} onChange={(e) => setDue(e.target.value)} />
        </Field>
        <div>
          <p className="mb-1.5 text-sm font-medium">Raised for</p>
          <Segmented
            value={raisedFor}
            onChange={setRaisedFor}
            options={[
              { value: "own", label: "Our own check" },
              { value: "customer", label: L("customer") },
            ]}
          />
        </div>
        {!!o?.boqItems.length && (
          <Field label={L("boq_item")} hint="Optional: the work the defect is in" className="col-span-2">
            <Select value={boqItemId} onChange={(e) => setItem(e.target.value)}>
              <option value="">None</option>
              {o.boqItems.map((i) => (
                <option key={i.id} value={i.id}>
                  {i.code} {i.name}
                </option>
              ))}
            </Select>
          </Field>
        )}
        {!snag && (
          <div className="col-span-2">
            <p className="mb-1.5 text-sm font-medium">Photos of the defect</p>
            <PhotoPicker files={photos} onChange={setPhotos} />
          </div>
        )}
      </form>
    </Modal>
  );
}
