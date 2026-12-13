import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { type FormEvent, useEffect, useRef, useState } from "react";
import { useToast } from "@/components/overlay";
import { Badge, Button, Card, CardBody, CardHeader, Input, Select } from "@/components/ui";
import { api } from "@/lib/api";
import { inSentence, useLabels } from "@/lib/labels";

const NEW = "__new";

/**
 * The project's customer (plan B5): the party of the upstream contract, the one running bills go to. Set here when
 * the project was created without one, or changed while no bill has gone out. `focus` scrolls to the card and puts
 * the cursor in the picker: the customer gap's fix link opens the settings this way.
 */
export function ProjectCustomerCard({ projectId, customerPartyId, canEdit, focus }: { projectId: string; customerPartyId: string | null; canEdit: boolean; focus: boolean }) {
  const L = useLabels();
  const qc = useQueryClient();
  const toast = useToast();
  const customers = useQuery({ queryKey: ["parties", "customer"], queryFn: () => api.get<{ id: string; name: string }[]>("/parties?role=customer") });
  const [choice, setChoice] = useState(customerPartyId ?? "");
  const [newName, setNewName] = useState("");
  const pickerRef = useRef<HTMLSelectElement>(null);
  const cardRef = useRef<HTMLDivElement>(null);
  // Follows the saved customer when it changes (saved here or elsewhere).
  useEffect(() => setChoice(customerPartyId ?? ""), [customerPartyId]);
  useEffect(() => {
    if (!focus) return;
    cardRef.current?.scrollIntoView({ block: "start", behavior: "smooth" });
    pickerRef.current?.focus({ preventScroll: true });
  }, [focus]);

  const save = useMutation({
    mutationFn: () => api.put<{ customerPartyId: string; customerName: string }>(`/projects/${projectId}/customer`, choice === NEW ? { newCustomerName: newName } : { customerPartyId: choice }),
    onSuccess: async (r) => {
      toast("ok", `${r.customerName} is now the ${inSentence(L("customer"))}`);
      setNewName("");
      // The project, its gaps and the customer list all change.
      await qc.invalidateQueries();
    },
    onError: (e) => toast("error", e.message),
  });
  const current = customers.data?.find((c) => c.id === customerPartyId);
  const changed = choice === NEW ? newName.trim().length > 0 : choice !== "" && choice !== customerPartyId;
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (changed) save.mutate();
  };

  return (
    <div ref={cardRef} className="scroll-mt-28">
      <Card>
        <CardHeader title={L("customer")} subtitle={`Who the ${inSentence(L("contract"))} is with: ${inSentence(L("running_bill", "many"))} go to them.`} />
        <CardBody className="pt-0">
          <form onSubmit={submit} role="group" aria-label={L("customer")} className="grid gap-x-10 gap-y-3 py-5 lg:grid-cols-[minmax(0,22rem)_minmax(0,1fr)]">
            <div>
              <div className="flex items-center gap-2">
                <h3 className="font-medium text-ink">{L("customer")}</h3>
                {customerPartyId ? <Badge tone="ok">Set</Badge> : <Badge tone="warn">Not set</Badge>}
              </div>
              <p className="mt-1 text-[0.8125rem] text-muted">
                {customerPartyId
                  ? `It changes only while no ${inSentence(L("running_bill"))} has gone to the ${inSentence(L("customer"))}.`
                  : `Needed before the first ${inSentence(L("running_bill"))}.`}
              </p>
            </div>
            {canEdit ? (
              <div className="flex min-w-0 flex-wrap items-center gap-3">
                <Select ref={pickerRef} aria-label={L("customer")} className="w-72" value={choice} onChange={(e) => setChoice(e.target.value)}>
                  {!customerPartyId && <option value="">Select</option>}
                  {customers.data?.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                  <option value={NEW}>+ Add new {inSentence(L("customer"))}</option>
                </Select>
                {choice === NEW && (
                  <Input aria-label={`New ${inSentence(L("customer"))} name`} placeholder={`New ${inSentence(L("customer"))} name`} className="w-72" value={newName} onChange={(e) => setNewName(e.target.value)} maxLength={200} autoFocus />
                )}
                <Button type="submit" variant="primary" disabled={!changed} loading={save.isPending}>
                  Save
                </Button>
              </div>
            ) : (
              <p className="self-center text-[0.9375rem] text-ink">{current?.name ?? "None yet"}</p>
            )}
          </form>
        </CardBody>
      </Card>
    </div>
  );
}
