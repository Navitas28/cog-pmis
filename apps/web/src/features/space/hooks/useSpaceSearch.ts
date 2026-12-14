import { useNavigate, useSearch } from "@tanstack/react-router";
import { useCallback, useMemo } from "react";
import { parseSpaceSearch, type SpaceSearch, serialiseSpaceSearch } from "../view-model/url-state";

/** How a change goes into the browser history: `push` makes a back step, `replace` (slider, playback) does not. */
export type HistoryMode = "push" | "replace";

/**
 * The 3D space's state in the URL (url-state.ts) and a setter that merges a change into it. Selection, mode, view and
 * explode push a history entry so back and forward step through them; the slider replaces, so a replay is one step.
 */
export function useSpaceSearch(): [SpaceSearch, (patch: Partial<SpaceSearch>, history?: HistoryMode) => void] {
  const raw = useSearch({ strict: false }) as Record<string, unknown>;
  const search = useMemo(() => parseSpaceSearch(raw), [raw]);
  const navigate = useNavigate();
  const update = useCallback(
    (patch: Partial<SpaceSearch>, history: HistoryMode = "push") =>
      void navigate({
        to: ".",
        search: ((prev: Record<string, unknown>) => serialiseSpaceSearch({ ...parseSpaceSearch(prev), ...patch })) as never,
        replace: history === "replace",
      }),
    [navigate],
  );
  return [search, update];
}
