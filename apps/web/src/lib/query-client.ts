import type { DataGapConflict } from "@pmis/shared";
import { MutationCache, QueryClient } from "@tanstack/react-query";
import { dataGapConflictOf, invalidateGaps } from "./api";

/**
 * The app's query client, with the handling every change shares (ADR 0026):
 * - any change that succeeds refreshes the data gaps on screen, so a banner or a blocked button follows the data
 *   without each mutation naming the gaps (only the gap queries on screen refetch, and they are cheap counts);
 * - a change refused for data gaps goes to onGapConflict, which lists the gaps with their fix links in place of the
 *   plain error message.
 */
export function createQueryClient({ onGapConflict }: { onGapConflict?: (conflict: DataGapConflict) => void } = {}): QueryClient {
  const qc: QueryClient = new QueryClient({
    defaultOptions: { queries: { retry: 1, refetchOnWindowFocus: false } },
    mutationCache: new MutationCache({
      onSuccess: () => {
        void invalidateGaps(qc);
      },
      onError: (error) => {
        const conflict = dataGapConflictOf(error);
        if (conflict) onGapConflict?.(conflict);
      },
    }),
  });
  return qc;
}
