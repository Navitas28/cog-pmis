import { ENTITY_DEFINITIONS, type EntityKey } from "@pmis/shared";
import { useMutation } from "@tanstack/react-query";
import { Download } from "lucide-react";
import { useToast } from "@/components/overlay";
import { Button } from "@/components/ui";
import { useAccess } from "@/features/auth/session";
import { downloadFile } from "@/lib/api";

/** Query string of the screen's filters; empty values are left out. */
export function filterQuery(filters: Record<string, string | boolean | null | undefined>): string {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(filters)) {
    if (v === null || v === undefined || v === false || (typeof v === "string" && !v.trim())) continue;
    q.set(k, String(typeof v === "string" ? v.trim() : v));
  }
  const s = q.toString();
  return s ? `?${s}` : "";
}

/**
 * Downloads an entity as Excel with the screen's current filters (domain model 20.3, ADR 0021). Shown only to roles
 * with export on the entity's module; the file holds only the columns the role sees.
 */
export function ExportButton({
  entity,
  path,
  filters = {},
  size,
  variant,
}: {
  entity: EntityKey;
  path: string;
  filters?: Record<string, string | boolean | null | undefined>;
  size?: "sm" | "md";
  variant?: "ghost";
}) {
  const { can } = useAccess();
  const toast = useToast();
  const def = ENTITY_DEFINITIONS[entity];
  const download = useMutation({
    mutationFn: () => downloadFile(`${path}${filterQuery(filters)}`, `${def.fileName}.xlsx`),
    onError: (e) => toast("error", e.message),
  });
  if (!can(def.module, "export")) return null;
  return (
    <Button size={size} variant={variant} loading={download.isPending} onClick={() => download.mutate()}>
      <Download className="size-4" /> Export Excel
    </Button>
  );
}
