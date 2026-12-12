import { ENTITY_TYPES, type EntityType } from "@pmis/shared";
import { MessagesSquare } from "lucide-react";
import { Button } from "@/components/ui";
import { useAccess } from "@/features/auth/session";
import { cn } from "@/lib/cn";
import { formatCount } from "@/lib/format";
import { inSentence, useLabels } from "@/lib/labels";
import { useCommentThread, useThread } from "./hooks";

/**
 * Opens a record's comment thread in the drawer over its own screen (ADR 0022), for the page actions of a record
 * screen that has no room for the thread itself. Shows how many comments there are.
 */
export function CommentsButton({ projectId, entityType, entityId }: { projectId: string; entityType: EntityType; entityId: string }) {
  const L = useLabels();
  const { can } = useAccess();
  const setThread = useThread();
  const canView = can(ENTITY_TYPES[entityType].module, "view");
  const thread = useCommentThread(projectId, entityType, entityId, canView);
  if (!canView) return null;
  const count = thread.data?.length ?? 0;
  return (
    <Button onClick={() => setThread({ type: entityType, id: entityId })}>
      <MessagesSquare className="size-4 text-brand-600" />
      {L("comment", "many")}
      {count > 0 && <CountChip count={count} />}
    </Button>
  );
}

/**
 * A compact comments button for a row of a list or grid: a quiet icon when the record has no comments, the icon and
 * the count in the accent colour when it has. Opens the record's thread in the drawer.
 */
export function RowCommentsButton({ entityType, entityId, name, count }: { entityType: EntityType; entityId: string; name: string; count: number }) {
  const L = useLabels();
  const setThread = useThread();
  const label = count > 0 ? `${formatCount(count)} ${inSentence(L("comment", count === 1 ? "one" : "many"))} on ${name}` : `${L("comment", "many")} on ${name}`;
  return (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation();
        setThread({ type: entityType, id: entityId });
      }}
      aria-label={label}
      title={label}
      className={cn(
        "inline-flex h-7 min-w-7 items-center justify-center gap-1 rounded-full px-1.5 text-[0.8125rem] font-medium transition-colors",
        count > 0 ? "text-brand-600 hover:bg-brand-50" : "text-slate-400 hover:bg-slate-100 hover:text-brand-600",
      )}
    >
      <MessagesSquare className="size-4" strokeWidth={1.75} />
      {count > 0 && <span className="tabular">{formatCount(count)}</span>}
    </button>
  );
}

function CountChip({ count }: { count: number }) {
  return <span className="tabular rounded-full bg-brand-50 px-2 text-[0.8125rem] font-medium leading-5 text-brand-700">{formatCount(count)}</span>;
}
