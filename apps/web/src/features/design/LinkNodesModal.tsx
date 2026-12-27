import { useMutation, useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Modal, useToast } from "@/components/overlay";
import { Button, ErrorNote } from "@/components/ui";
import { api } from "@/lib/api";
import { inSentence, useLabels } from "@/lib/labels";
import type { LocationRow } from "@/lib/types";
import type { DesignFileDetail } from "./types";
import { useDesignRefresh } from "./design-ui";

/**
 * Picks the locations a design file is linked to (plan slice 4): the whole list is saved at once. A location shows the
 * files linked to it and to what is below it, so a typical plan is linked to the tower or to each level it serves.
 */
export function LinkNodesModal({ projectId, file, onClose }: { projectId: string; file: DesignFileDetail; onClose: () => void }) {
  const L = useLabels();
  const toast = useToast();
  const refresh = useDesignRefresh(projectId);
  const locations = useQuery({ queryKey: ["locations", projectId], queryFn: () => api.get<LocationRow[]>(`/projects/${projectId}/locations`) });
  const [picked, setPicked] = useState<Set<string>>(() => new Set(file.nodes.map((n) => n.id)));
  const save = useMutation({
    mutationFn: () => api.put<DesignFileDetail>(`/projects/${projectId}/design/files/${file.id}/nodes`, { nodeIds: [...picked] }),
    onSuccess: async () => {
      toast("ok", "Links saved");
      await refresh();
      onClose();
    },
    onError: (e) => toast("error", e.message),
  });
  const toggle = (id: string) =>
    setPicked((p) => {
      const next = new Set(p);
      if (!next.delete(id)) next.add(id);
      return next;
    });

  return (
    <Modal
      open
      onClose={onClose}
      title={`Link to ${inSentence(L("location", "many"))}`}
      subtitle={`The file then shows in the ${inSentence(L("drawing", "many"))} of each ${inSentence(L("location"))} and of the ones above it.`}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" loading={save.isPending} onClick={() => save.mutate()}>
            Save links
          </Button>
        </>
      }
    >
      {locations.isLoading ? (
        <p className="py-6 text-center text-sm text-muted">Loading</p>
      ) : locations.error ? (
        <ErrorNote error={locations.error} />
      ) : (locations.data ?? []).length === 0 ? (
        <p className="py-6 text-center text-sm text-muted">This project has no {inSentence(L("location", "many"))} yet.</p>
      ) : (
        <ul aria-label={L("location", "many")} className="max-h-[50vh] space-y-0.5 overflow-auto">
          {(locations.data ?? []).map((n) => (
            <li key={n.id} style={{ paddingLeft: `${n.depth * 1.25}rem` }}>
              <label className="flex items-center gap-2 rounded px-1 py-1 text-sm hover:bg-slate-50">
                <input type="checkbox" checked={picked.has(n.id)} onChange={() => toggle(n.id)} className="size-4 accent-brand-600" />
                <span className="truncate">{n.name}</span>
                <span className="text-xs text-muted">{L(n.nodeType)}</span>
              </label>
            </li>
          ))}
        </ul>
      )}
    </Modal>
  );
}
