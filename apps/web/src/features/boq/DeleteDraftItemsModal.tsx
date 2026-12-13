import { useMutation } from "@tanstack/react-query";
import { Modal, useToast } from "@/components/overlay";
import { Button } from "@/components/ui";
import { api } from "@/lib/api";
import { inSentence, useLabels } from "@/lib/labels";
import type { BoqRow } from "@/lib/types";

/**
 * Confirms deleting draft BOQ items with their sub-items (domain model 10.2). Each item is deleted on its own and
 * recorded in the audit log; activities that name a deleted item keep the name and wait as pending linked work.
 */
export function DeleteDraftItemsModal({ projectId, roots, count, onClose, onDone }: { projectId: string; roots: BoqRow[]; count: number; onClose: () => void; onDone: () => Promise<void> }) {
  const L = useLabels();
  const toast = useToast();
  const item = (n: number) => inSentence(L("boq_item", n === 1 ? "one" : "many"));
  const subItems = count - roots.length;
  const one = count === 1;
  const remove = useMutation({
    mutationFn: async () => {
      for (const r of roots) await api.del(`/projects/${projectId}/boq/items/${r.id}`);
    },
    onSuccess: async () => {
      toast("ok", `${count} draft ${item(count)} deleted`);
      await onDone();
      onClose();
    },
    onError: async (e) => {
      toast("error", e.message);
      // Some may be gone already: the grid shows what is left.
      await onDone();
    },
  });
  return (
    <Modal
      open
      onClose={onClose}
      title={`Delete ${count} draft ${item(count)}?`}
      footer={
        <>
          <Button onClick={onClose}>{one ? "Keep it" : "Keep them"}</Button>
          <Button variant="danger" loading={remove.isPending} onClick={() => remove.mutate()}>
            Delete {count} {item(count)}
          </Button>
        </>
      }
    >
      <div className="space-y-3 text-[0.9375rem]">
        <ul className="max-h-48 space-y-1 overflow-y-auto rounded-xl border border-line px-4 py-3 text-sm">
          {roots.map((r) => (
            <li key={r.id} className="flex gap-3">
              <span className="tabular shrink-0 text-muted">{r.code}</span>
              <span className="min-w-0 truncate">{r.name}</span>
            </li>
          ))}
        </ul>
        {subItems > 0 && (
          <p>
            With {subItems === 1 ? "its" : "their"} {subItems} {inSentence(L("sub_item", subItems === 1 ? "one" : "many"))}.
          </p>
        )}
        <p className="text-muted">
          {one ? "It was" : "They were"} never submitted for {inSentence(L("approval"))}, so nothing on the contract changes. {L("activity", "many")} that name {one ? "it" : "them"} keep the name and wait as
          pending linked work; they link again once an item with the same code has quantities placed.
        </p>
      </div>
    </Modal>
  );
}
