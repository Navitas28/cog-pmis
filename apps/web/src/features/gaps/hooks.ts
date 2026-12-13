import { type DataGapList, GAP_ACTION_AREA, type GapAction, type GapArea } from "@pmis/shared";
import { useQuery } from "@tanstack/react-query";
import { useMemo } from "react";
import { useProjectId } from "@/features/project/useProject";
import { api, GAPS_KEY } from "@/lib/api";
import { useLabels } from "@/lib/labels";
import { amountGaps, type GapBlock, gapBlock } from "./gap-logic";

/**
 * The open data gaps of the current project on one screen (ADR 0026), blocking first, texts already labelled.
 * Every change that succeeds refreshes them (lib/query-client.ts); between changes they stay cached for a minute.
 */
export function useDataGaps(area: GapArea) {
  const projectId = useProjectId();
  return useQuery({
    queryKey: [...GAPS_KEY, projectId, area],
    queryFn: () => api.get<DataGapList>(`/projects/${projectId}/gaps?area=${area}`),
    enabled: !!projectId,
    staleTime: 60_000,
    select: (d) => d.gaps,
  });
}

/**
 * Whether an action's button is refused by open gaps, with the reason for its tooltip. Reads the gaps of the action's
 * own screen (GAP_ACTION_AREA), which hold every rule that blocks it. The server refuses the action the same way.
 */
export function useGapBlocked(action: GapAction): GapBlock {
  const L = useLabels();
  const { data } = useDataGaps(GAP_ACTION_AREA[action]);
  return useMemo(() => gapBlock(data ?? [], action, L), [data, action, L]);
}

/** Whether money totals on this screen leave items out (no rate or no quantity), and the gaps that say so. */
export function useMoneyPartial(area: GapArea) {
  const { data } = useDataGaps(area);
  return useMemo(() => {
    const gaps = amountGaps(data ?? []);
    return { partial: gaps.length > 0, gaps };
  }, [data]);
}
