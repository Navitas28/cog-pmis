import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { categoriesOf, DEFAULT_SETTINGS, type SettingsPatchInput, VERTICAL_PACKS } from "@pmis/shared";
import { Page } from "@/components/Page";
import { useToast } from "@/components/overlay";
import { ErrorNote, PageLoading, PillAction } from "@/components/ui";
import { useAccess } from "@/features/auth/session";
import { api } from "@/lib/api";
import { inSentence, useLabels } from "@/lib/labels";
import type { TenantSettings } from "@/lib/types";
import { SettingsForm } from "./SettingsForm";
import { SettingsTabs } from "./SettingsTabs";

/** Item categories the vertical packs know, suggested for cost loading curves. */
const PACK_CATEGORIES = [...new Set(Object.values(VERTICAL_PACKS).flatMap(categoriesOf))];

/** Company settings: the defaults every project follows unless it sets its own. Admins change them. */
export function TenantSettingsPage() {
  const L = useLabels();
  const navigate = useNavigate();
  const toast = useToast();
  const qc = useQueryClient();
  const { can } = useAccess();
  const settings = useQuery({ queryKey: ["tenant-settings"], queryFn: () => api.get<TenantSettings>("/settings") });
  const save = useMutation({
    mutationFn: (patch: SettingsPatchInput) => api.patch<TenantSettings>("/settings", patch),
    onSuccess: async () => {
      toast("ok", `${L("tenant")} settings saved`);
      // Thresholds and periods show on most screens.
      await qc.invalidateQueries();
    },
    onError: (e) => toast("error", e.message),
  });
  const canEdit = can("settings", "edit");
  return (
    <Page title={`${L("tenant")} settings`} subtitle={`Defaults for every ${inSentence(L("project"))}. A ${inSentence(L("project"))} can set its own.${canEdit ? "" : " Your role cannot change these."}`}>
      <SettingsTabs />
      {settings.isLoading ? (
        <PageLoading />
      ) : settings.error ? (
        <ErrorNote error={settings.error} />
      ) : (
        <SettingsForm
          scope="tenant"
          inherited={DEFAULT_SETTINGS}
          overrides={settings.data!.overrides}
          canEdit={canEdit}
          saving={save.isPending}
          onSave={(input) => save.mutate(input)}
          categories={PACK_CATEGORIES}
          importLog={<PillAction onClick={() => navigate({ to: "/settings/parties/imports" })}>Import log</PillAction>}
        />
      )}
    </Page>
  );
}
