import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { SettingsUpdateInput } from "@pmis/shared";
import { Page } from "@/components/Page";
import { useToast } from "@/components/overlay";
import { ErrorNote, PageLoading } from "@/components/ui";
import { useMe } from "@/features/auth/session";
import { periodLabel } from "@/features/periods/PeriodsPage";
import { useProject, useProjectId } from "@/features/project/useProject";
import { api } from "@/lib/api";
import { inSentence, useLabels } from "@/lib/labels";
import type { PeriodList, ProjectSettings } from "@/lib/types";
import { SettingsForm } from "./SettingsForm";

/** Project settings: overrides of the company settings for this project. Project managers change them. */
export function ProjectSettingsPage() {
  const projectId = useProjectId();
  const project = useProject();
  const L = useLabels();
  const toast = useToast();
  const qc = useQueryClient();
  const { data: me } = useMe();
  const settings = useQuery({ queryKey: ["project-settings", projectId], queryFn: () => api.get<ProjectSettings>(`/projects/${projectId}/settings`) });
  const periods = useQuery({ queryKey: ["periods", projectId], queryFn: () => api.get<PeriodList>(`/projects/${projectId}/periods`) });
  const save = useMutation({
    mutationFn: (input: SettingsUpdateInput) => api.put<ProjectSettings>(`/projects/${projectId}/settings`, input),
    onSuccess: async () => {
      toast("ok", `${L("project")} settings saved`);
      await qc.invalidateQueries();
    },
    onError: (e) => toast("error", e.message),
  });
  const canEdit = me?.role === "admin" || me?.role === "project_manager";
  const next = periods.data?.next;
  return (
    <Page
      title="Settings"
      subtitle={`${project.data?.name ?? ""}. Settings not set here follow the ${inSentence(L("tenant"))} settings.${canEdit ? "" : " Only project managers can change these."}`}
    >
      {settings.isLoading ? (
        <PageLoading />
      ) : settings.error ? (
        <ErrorNote error={settings.error} />
      ) : (
        <SettingsForm
          key={JSON.stringify(settings.data!.overrides)}
          scope="project"
          inherited={settings.data!.inherited}
          overrides={settings.data!.overrides}
          canEdit={canEdit}
          saving={save.isPending}
          onSave={(input) => save.mutate(input)}
          periodNote={
            next
              ? `The next ${inSentence(L("period"))} is ${periodLabel({ kind: periods.data!.kind, ...next })} (${next.start} to ${next.end}). ${L("period", "many")} already opened keep their dates.`
              : undefined
          }
        />
      )}
    </Page>
  );
}
