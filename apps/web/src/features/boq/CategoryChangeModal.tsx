import { useMutation } from "@tanstack/react-query";
import { ArrowRight } from "lucide-react";
import { Modal, useToast } from "@/components/overlay";
import { Badge, Button } from "@/components/ui";
import { api } from "@/lib/api";
import { inSentence, useLabels } from "@/lib/labels";
import type { BoqRow } from "@/lib/types";

/** Error code of the API's answer when an item with progress recorded by stage changes category (domain model 12.3). */
export const STAGED_CATEGORY_CHANGE = "category_change_with_staged_progress";

export interface CategoryChange {
  id: string;
  /** The category asked for; null for none. */
  category: string | null;
  /** The API's explanation: how many updates were recorded by stage and what happens to them. */
  message: string;
}

/**
 * Confirms a category change of an item whose progress was recorded by stage. The recorded updates stay as they are
 * (progress values are never overwritten); later updates use the stage list of the new category.
 */
export function CategoryChangeModal({ projectId, change, item, onClose, onDone }: { projectId: string; change: CategoryChange; item: BoqRow | null; onClose: () => void; onDone: () => Promise<void> }) {
  const L = useLabels();
  const toast = useToast();
  const name = (key: string | null) => (key ? L(key) : "None");
  const save = useMutation({
    mutationFn: () => api.patch(`/projects/${projectId}/boq/items/${change.id}`, { category: change.category, confirmStageChange: true }),
    onSuccess: async () => {
      toast("ok", `${L("category")} changed to ${name(change.category)}`);
      await onDone();
      onClose();
    },
    onError: (e) => toast("error", e.message),
  });
  return (
    <Modal
      open
      onClose={onClose}
      title={`Change the ${inSentence(L("category"))}?`}
      subtitle={item ? `${item.code} ${item.name}` : undefined}
      footer={
        <>
          <Button onClick={onClose}>Keep {name(item?.category ?? null)}</Button>
          <Button variant="primary" loading={save.isPending} onClick={() => save.mutate()}>
            Change to {name(change.category)}
          </Button>
        </>
      }
    >
      <div className="space-y-4 text-[0.9375rem]">
        <p className="flex items-center gap-2" aria-label={`From ${name(item?.category ?? null)} to ${name(change.category)}`}>
          <Badge tone="neutral">{name(item?.category ?? null)}</Badge>
          <ArrowRight className="size-4 text-muted" aria-hidden />
          <Badge tone="brand">{name(change.category)}</Badge>
        </p>
        <p className="text-ink">{change.message}</p>
      </div>
    </Modal>
  );
}
