import { type LabelContext, type LabelOverrides, resolveLabel, type VerticalKey } from "@pmis/shared";
import { createContext, type ReactNode, useCallback, useContext, useMemo } from "react";

/**
 * Label helper. UI code never hardcodes domain words; it asks for a label by key (ADR 0003).
 * Usage: const L = useLabels(); L("site") -> "Site" or "Package" depending on vertical and overrides.
 */
const Ctx = createContext<LabelContext>({});

export function LabelScope({ vertical, tenant, project, children }: { vertical?: VerticalKey | null; tenant?: LabelOverrides; project?: LabelOverrides; children: ReactNode }) {
  const parent = useContext(Ctx);
  const value = useMemo(
    () => ({ vertical: vertical ?? parent.vertical, tenant: tenant ?? parent.tenant, project: project ?? parent.project }),
    [vertical, tenant, project, parent],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useLabels() {
  const ctx = useContext(Ctx);
  return useCallback((key: string, form: "one" | "many" | "short" = "one") => resolveLabel(key, ctx, form), [ctx]);
}

/** A label for use inside a sentence: "Location" becomes "location", but "AI estimate" and "BOQ item" keep their acronym. */
export function inSentence(label: string): string {
  const first = label.split(" ")[0] ?? "";
  return first.length > 1 && first === first.toUpperCase() ? label : label.charAt(0).toLowerCase() + label.slice(1);
}
