import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { categoriesOf, getPack, type SettingsPatchInput } from "@pmis/shared";
import { useMemo } from "react";
import { useFixFilter } from "@/components/fix-filter";
import { Page } from "@/components/Page";
import { useToast } from "@/components/overlay";
import { ErrorNote, PageLoading, PillAction } from "@/components/ui";
import { useAccess } from "@/features/auth/session";
import { periodLabel } from "@/features/periods/PeriodsPage";
import { useProject, useProjectId } from "@/features/project/useProject";
import { api } from "@/lib/api";
import { inSentence, useLabels } from "@/lib/labels";
import type { BoqRow, PeriodList, ProjectSettings } from "@/lib/types";
import { DeleteProjectCard } from "./DeleteProject";
import { ProjectCustomerCard } from "./ProjectCustomerCard";
import { SettingsForm } from "./SettingsForm";

/** Project settings: overrides of the company settings for this project. Project managers change them. */
export function ProjectSettingsPage() {
  const projectId = useProjectId();
  const project = useProject();
  const L = useLabels();
  const navigate = useNavigate();
  const toast = useToast();
  const qc = useQueryClient();
  const { can } = useAccess();
  const settings = useQuery({ queryKey: ["project-settings", projectId], queryFn: () => api.get<ProjectSettings>(`/projects/${projectId}/settings`) });
  const periods = useQuery({ queryKey: ["periods", projectId], queryFn: () => api.get<PeriodList>(`/projects/${projectId}/periods`) });
  const boq = useQuery({ queryKey: ["boq", projectId], queryFn: () => api.get<BoqRow[]>(`/projects/${projectId}/boq`) });
  // Categories used on this project's BOQ first, then the vertical's own.
  const vertical = project.data?.vertical;
  const categories = useMemo(() => {
    const used = (boq.data ?? []).map((i) => i.category?.trim()).filter((c): c is string => !!c);
    const pack = vertical ? categoriesOf(getPack(vertical)) : [];
    return [...new Map([...used, ...pack].map((c) => [c.toLowerCase(), c])).values()];
  }, [boq.data, vertical]);
  const save = useMutation({
    mutationFn: (patch: SettingsPatchInput) => api.patch<ProjectSettings>(`/projects/${projectId}/settings`, patch),
    onSuccess: async () => {
      toast("ok", `${L("project")} settings saved`);
      await qc.invalidateQueries();
    },
    onError: (e) => toast("error", e.message),
  });
  const canEdit = can("projects", "edit");
  const next = periods.data?.next;
  // The customer gap's fix link (/settings?section=customer) opens the page at the customer.
  const fix = useFixFilter("/settings");
  return (
    <Page
      title={L("project_settings")}
      subtitle={`${project.data?.name ?? ""}. Settings not set here follow the ${inSentence(L("tenant"))} settings.${canEdit ? "" : " Your role cannot change these."}`}
    >
      {project.data && <ProjectCustomerCard key={project.data.customerPartyId ?? "none"} projectId={projectId} customerPartyId={project.data.customerPartyId} canEdit={canEdit} focus={fix.rule === "contract_no_customer"} />}
      {settings.isLoading ? (
        <PageLoading />
      ) : settings.error ? (
        <ErrorNote error={settings.error} />
      ) : (
        <SettingsForm
          key={projectId}
          scope="project"
          inherited={settings.data!.inherited}
          overrides={settings.data!.overrides}
          canEdit={canEdit}
          saving={save.isPending}
          onSave={(input) => save.mutate(input)}
          categories={categories}
          importLog={<PillAction onClick={() => navigate({ to: "/projects/$projectId/imports", params: { projectId } })}>Import log</PillAction>}
          periodNote={
            next
              ? `The next ${inSentence(L("period"))} is ${periodLabel({ kind: periods.data!.kind, ...next })} (${next.start} to ${next.end}). ${L("period", "many")} already opened keep their dates.`
              : undefined
          }
        />
      )}
      {project.data && <DeleteProjectCard project={project.data} />}
    </Page>
  );
}
