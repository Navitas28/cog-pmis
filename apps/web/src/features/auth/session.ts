import { type Action, can, type ModuleKey, type SensitivityTag, sees } from "@pmis/shared";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useMemo } from "react";
import { api, ApiError } from "@/lib/api";
import type { Me } from "@/lib/types";

export const meQueryKey = ["me"] as const;

export function useMe() {
  return useQuery({
    queryKey: meQueryKey,
    queryFn: async () => {
      try {
        return await api.get<Me>("/auth/me");
      } catch (e) {
        if (e instanceof ApiError && e.status === 401) return null;
        throw e;
      }
    },
    staleTime: 5 * 60_000,
  });
}

export function useLogout() {
  const qc = useQueryClient();
  return async () => {
    await api.post("/auth/logout");
    qc.clear();
    window.location.assign("/login");
  };
}

/**
 * What the signed-in person's role allows (ADR 0019): module actions and field visibility. Screens use it to offer only
 * what the API will accept and to leave out columns and cards the role does not see; the API enforces both anyway.
 */
export function useAccess() {
  const { data: me } = useMe();
  const access = me?.access;
  return useMemo(
    () => ({
      access,
      /** Whether the role has the action on the module. False while loading. */
      can: (module: ModuleKey, action: Action) => can(access, module, action),
      /** Whether the role sees fields with the sensitivity tag. False while loading. */
      sees: (tag: SensitivityTag) => sees(access, tag),
      /** Sees every project of the company without being added to it. */
      allProjects: !!access?.allProjects,
    }),
    [access],
  );
}
