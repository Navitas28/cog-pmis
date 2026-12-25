const TABS = ["chat", "table", "conversations", "usage"] as const;
type Tab = (typeof TABS)[number];
export interface AnalystSearch {
  tab?: Tab;
  /** The project questions are about; none for all of them. */
  project?: string;
}
export const validateAnalystSearch = (s: Record<string, unknown>): AnalystSearch => ({
  ...(TABS.includes(s.tab as Tab) ? { tab: s.tab as Tab } : {}),
  ...(typeof s.project === "string" ? { project: s.project } : {}),
});
