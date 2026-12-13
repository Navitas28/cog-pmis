import { ENTITY_DEFINITIONS, type EntityKey } from "@pmis/shared";
import { useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { History, Upload } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui";
import { useAccess } from "@/features/auth/session";
import { ImportWizard } from "./ImportWizard";

/**
 * "Import Excel" for a list screen (domain model 20.2), with a link to the import log. Shown to roles with create on
 * the entity's module. `invalidate` names the queries of the screen's list, refreshed after an import (or `onDone`
 * refreshes the screen). `label` names the button where a screen imports more than one entity (the BOQ page imports
 * items and allocations) or more than Excel. The files the import reads come from the API's readers.
 */
export function ImportButton({
  entity,
  projectId,
  invalidate,
  onDone,
  label = "Import Excel",
}: {
  entity: EntityKey;
  projectId: string | null;
  invalidate?: readonly unknown[];
  /** Refreshes the screen after an import, instead of invalidating one query. */
  onDone?: () => Promise<unknown> | void;
  label?: string;
}) {
  const { can } = useAccess();
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  if (!can(ENTITY_DEFINITIONS[entity].module, "create")) return null;
  return (
    <>
      {projectId ? (
        <Link to="/projects/$projectId/imports" params={{ projectId }} className="inline-flex items-center gap-1.5 px-1 text-sm font-medium text-brand-700 hover:underline">
          <History className="size-4" /> Import log
        </Link>
      ) : (
        <Link to="/settings/parties/imports" className="inline-flex items-center gap-1.5 px-1 text-sm font-medium text-brand-700 hover:underline">
          <History className="size-4" /> Import log
        </Link>
      )}
      <Button onClick={() => setOpen(true)}>
        <Upload className="size-4" /> {label}
      </Button>
      {open && <ImportWizard entity={entity} projectId={projectId} onClose={() => setOpen(false)} onDone={onDone ?? (() => qc.invalidateQueries({ queryKey: [...(invalidate ?? [])] }))} />}
    </>
  );
}
