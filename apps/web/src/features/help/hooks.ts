import type { HelpChecklist, HelpChecklistEntry, HelpChecklistInput, HelpGuide, HelpGuideSummary, HelpRouteMap, HelpSample, HelpSearchHit, HelpStepId, HelpTeamProgress } from "@pmis/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useMe } from "@/features/auth/session";
import { api } from "@/lib/api";
import type { Me } from "@/lib/types";

/**
 * Whether the signed-in person sees the help module: only users of a test company do (ADR 0028). The API answers 404
 * to everyone else, so this only keeps the menu and the "?" buttons out of their way.
 */
export function helpEnabledFor(me: Me | null | undefined): boolean {
  return me?.tenant?.test === true;
}

export function useHelpEnabled(): boolean {
  return helpEnabledFor(useMe().data);
}

/** The test lead view is for the test company's admins (ADR 0028). */
export function isTestLead(me: Me | null | undefined): boolean {
  return helpEnabledFor(me) && me?.role === "admin";
}

export const helpKeys = {
  all: ["help"] as const,
  guides: () => ["help", "guides"] as const,
  guide: (slug: string) => ["help", "guides", slug] as const,
  search: (q: string) => ["help", "search", q] as const,
  routes: () => ["help", "routes"] as const,
  samples: () => ["help", "samples"] as const,
  checklist: () => ["help", "checklist"] as const,
  team: () => ["help", "checklist", "team"] as const,
};

/** Guides change only with a deployment, so they are fetched once per session. */
const GUIDE_STALE_MS = 30 * 60_000;

export function useGuides() {
  const enabled = useHelpEnabled();
  return useQuery({ queryKey: helpKeys.guides(), queryFn: () => api.get<HelpGuideSummary[]>("/help/guides"), enabled, staleTime: GUIDE_STALE_MS });
}

export function useGuide(slug: string) {
  const enabled = useHelpEnabled();
  return useQuery({ queryKey: helpKeys.guide(slug), queryFn: () => api.get<HelpGuide>(`/help/guides/${encodeURIComponent(slug)}`), enabled, staleTime: GUIDE_STALE_MS });
}

/** The shortest search the API takes (help/search, 2 to 100 characters). */
export const SEARCH_MIN = 2;
export const SEARCH_MAX = 100;

export function useHelpSearch(q: string) {
  const enabled = useHelpEnabled() && q.length >= SEARCH_MIN;
  return useQuery({
    queryKey: helpKeys.search(q),
    queryFn: () => api.get<HelpSearchHit[]>(`/help/search?q=${encodeURIComponent(q)}`),
    enabled,
    staleTime: GUIDE_STALE_MS,
    placeholderData: (previous) => previous,
  });
}

export function useHelpRoutes() {
  const enabled = useHelpEnabled();
  return useQuery({ queryKey: helpKeys.routes(), queryFn: () => api.get<HelpRouteMap>("/help/routes"), enabled, staleTime: GUIDE_STALE_MS });
}

export function useHelpSamples() {
  const enabled = useHelpEnabled();
  return useQuery({ queryKey: helpKeys.samples(), queryFn: () => api.get<HelpSample[]>("/help/samples"), enabled, staleTime: GUIDE_STALE_MS });
}

export function useChecklist() {
  const enabled = useHelpEnabled();
  return useQuery({ queryKey: helpKeys.checklist(), queryFn: () => api.get<HelpChecklist>("/help/checklist"), enabled });
}

export function useSaveChecklistEntry() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ stepId, input }: { stepId: HelpStepId; input: HelpChecklistInput }) => api.put<HelpChecklistEntry>(`/help/checklist/${encodeURIComponent(stepId)}`, input),
    onSuccess: (entry) => {
      qc.setQueryData<HelpChecklist>(helpKeys.checklist(), (old) =>
        old ? { entries: old.entries.some((e) => e.stepId === entry.stepId) ? old.entries.map((e) => (e.stepId === entry.stepId ? entry : e)) : [...old.entries, entry] } : old,
      );
      void qc.invalidateQueries({ queryKey: helpKeys.checklist() });
    },
  });
}

export function useTeamProgress() {
  const { data: me } = useMe();
  return useQuery({ queryKey: helpKeys.team(), queryFn: () => api.get<HelpTeamProgress>("/help/checklist/team"), enabled: isTestLead(me) });
}
