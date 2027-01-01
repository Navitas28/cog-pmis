import { typedNumber } from "@pmis/shared";
import { useMutation } from "@tanstack/react-query";
import { type FormEvent, useState } from "react";
import { Modal, useToast } from "@/components/overlay";
import { Button, Field, Input, Select } from "@/components/ui";
import { api } from "@/lib/api";
import { inSentence, useLabels } from "@/lib/labels";
import type { BoqRow } from "@/lib/types";

/** An optional number box: empty is none; text that is not a number is refused rather than saved as none. */
const numberOrNull = (v: string) => {
  if (!v.trim()) return null;
  const n = typedNumber(v);
  if (Number.isNaN(n)) throw new Error(`"${v}" is not a number. Type it like 1500 or 1,00,000.50`);
  return n;
};

export function AddItemModal({ projectId, parent, categories, onClose, onDone }: { projectId: string; parent: BoqRow | null; categories: string[]; onClose: () => void; onDone: () => Promise<void> }) {
  const L = useLabels();
  const toast = useToast();
  // A sub-item starts with the category of the item it goes under (domain model 9.2).
  const inherited = parent?.category && categories.includes(parent.category) ? parent.category : "";
  const [f, setF] = useState({ code: "", name: "", category: inherited, unit: "", quantity: "", rate: "" });
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF((x) => ({ ...x, [k]: e.target.value }));
  const create = useMutation({
    mutationFn: () =>
      api.post(`/projects/${projectId}/boq/items`, {
        parentId: parent?.id ?? null,
        code: f.code || undefined,
        name: f.name,
        ...(categories.length ? { category: f.category || null } : {}),
        unit: f.unit || null,
        quantity: numberOrNull(f.quantity),
        rate: numberOrNull(f.rate),
      }),
    onSuccess: async () => {
      toast("ok", parent ? `${L("sub_item")} added` : "Item added");
      await onDone();
      onClose();
    },
    onError: (e) => toast("error", e.message),
  });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    create.mutate();
  };
  return (
    <Modal
      open
      onClose={onClose}
      title={parent ? `Add ${inSentence(L("sub_item"))} under ${parent.code}` : "Add item"}
      subtitle={parent?.isLeaf ? `${parent.code} becomes a group; its quantity and rate move to sub-items.` : undefined}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" loading={create.isPending} onClick={submit} disabled={!f.name.trim()}>
            Add
          </Button>
        </>
      }
    >
      <form onSubmit={submit} className="grid grid-cols-2 gap-4">
        <Field label="Code" hint={parent ? `Leave empty for ${parent.code}.next` : "Leave empty for the next number"}>
          <Input value={f.code} onChange={set("code")} />
        </Field>
        <Field label={L("measure_unit")}>
          <Input value={f.unit} onChange={set("unit")} placeholder="m3" />
        </Field>
        <div className="col-span-2">
          <Field label="Description">
            <Input value={f.name} onChange={set("name")} autoFocus required />
          </Field>
        </div>
        {categories.length > 0 && (
          <div className="col-span-2">
            <Field label={L("category")} hint={inherited && f.category === inherited ? `Taken from ${parent!.code}. It picks the ${inSentence(L("stage", "many"))} progress is recorded by.` : `Picks the ${inSentence(L("stage", "many"))} progress is recorded by.`}>
              <Select value={f.category} onChange={set("category")}>
                <option value="">None</option>
                {categories.map((k) => (
                  <option key={k} value={k}>
                    {L(k)}
                  </option>
                ))}
              </Select>
            </Field>
          </div>
        )}
        <Field label="Quantity">
          <Input inputMode="decimal" value={f.quantity} onChange={set("quantity")} />
        </Field>
        <Field label="Rate">
          <Input inputMode="decimal" value={f.rate} onChange={set("rate")} />
        </Field>
      </form>
    </Modal>
  );
}
