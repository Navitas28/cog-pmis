import { ADMIN_ROLE } from "@pmis/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { Trash2 } from "lucide-react";
import { useState } from "react";
import { Modal, useToast } from "@/components/overlay";
import { Button, Card, CardHeader, ErrorNote } from "@/components/ui";
import { useAccess } from "@/features/auth/session";
import { api } from "@/lib/api";
import { inSentence, useLabels } from "@/lib/labels";
import type { Project } from "@/lib/types";

/** Deletes a project for good after asking once more (ADR 0045). Renders nothing for anyone but an admin; the API refuses them too. */
export function DeleteProjectButton({ project }: { project: Project }) {
  const L = useLabels();
  const { access } = useAccess();
  const [asking, setAsking] = useState(false);
  if (access?.role.key !== ADMIN_ROLE) return null;
  return (
    <>
      <Button variant="danger" onClick={() => setAsking(true)}>
        <Trash2 className="size-4" /> Delete {inSentence(L("project"))}
      </Button>
      {asking && <DeleteProjectModal project={project} onClose={() => setAsking(false)} />}
    </>
  );
}

/** The delete action of the project settings, for admins only. */
export function DeleteProjectCard({ project }: { project: Project }) {
  const L = useLabels();
  const { access } = useAccess();
  if (access?.role.key !== ADMIN_ROLE) return null;
  const P = inSentence(L("project"));
  return (
    <Card className="pb-4">
      <CardHeader title={`Delete ${P}`} subtitle={`Deletes this ${P} and everything in it permanently. Only an ${inSentence(L("admin"))} can do this.`} actions={<DeleteProjectButton project={project} />} />
    </Card>
  );
}

function DeleteProjectModal({ project, onClose }: { project: Project; onClose: () => void }) {
  const L = useLabels();
  const P = inSentence(L("project"));
  const qc = useQueryClient();
  const toast = useToast();
  const navigate = useNavigate();
  const preview = useQuery({ queryKey: ["project-deletion", project.id], queryFn: () => api.get<{ holds: string[] }>(`/projects/${project.id}/deletion`), staleTime: 0, gcTime: 0 });
  const remove = useMutation({
    mutationFn: () => api.del(`/projects/${project.id}`),
    onSuccess: async () => {
      // Leave first, so no screen of the project asks for it again; then drop what is remembered of it.
      await navigate({ to: "/", replace: true });
      toast("ok", `${project.name} deleted`);
      qc.removeQueries({ predicate: (q) => q.queryKey.includes(project.id) });
      await qc.invalidateQueries();
    },
  });
  // A deletion on its way cannot be called back, so the question stays open until it answers.
  const close = () => {
    if (!remove.isPending) onClose();
  };
  return (
    <Modal
      open
      onClose={close}
      title={`Delete ${project.name}?`}
      subtitle={project.code}
      footer={
        <>
          <Button variant="ghost" onClick={close} disabled={remove.isPending}>
            Cancel
          </Button>
          <Button variant="danger" loading={remove.isPending} disabled={preview.isLoading} onClick={() => remove.mutate()}>
            <Trash2 className="size-4" /> Delete permanently
          </Button>
        </>
      }
    >
      <p className="text-[0.9375rem]">This will delete the {P} permanently, with everything in it and its files. It cannot be undone. Do you still want to delete it?</p>
      {preview.isLoading && <p className="mt-4 text-sm text-muted">Checking what is in it</p>}
      {!!preview.data?.holds.length && (
        <div className="mt-4 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
          <p className="font-medium">You will lose:</p>
          <ul className="mt-1 list-disc columns-2 pl-5">
            {preview.data.holds.map((h) => (
              <li key={h}>{h}</li>
            ))}
          </ul>
        </div>
      )}
      {(remove.error ?? preview.error) && (
        <div className="mt-4">
          <ErrorNote error={remove.error ?? preview.error} compact />
        </div>
      )}
    </Modal>
  );
}
