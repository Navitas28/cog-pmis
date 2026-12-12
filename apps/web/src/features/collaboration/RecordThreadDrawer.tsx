import { useQuery } from "@tanstack/react-query";
import { useNavigate, useParams, useSearch } from "@tanstack/react-router";
import { Drawer } from "@/components/overlay";
import { ErrorNote, PageLoading } from "@/components/ui";
import { api } from "@/lib/api";
import { useLabels } from "@/lib/labels";
import { CommentsPanel } from "./CommentsPanel";
import { parseThread } from "./records";
import type { RecordRef } from "./types";

/**
 * The comment thread of a record, over whatever project screen is open, when the URL says `?thread=<type>:<id>`.
 * Notifications, tasks and emails open records this way, so every record type has its thread one link away.
 */
export function RecordThreadDrawer() {
  const search = useSearch({ strict: false }) as { thread?: unknown };
  const { projectId } = useParams({ strict: false }) as { projectId?: string };
  const thread = parseThread(search.thread);
  const navigate = useNavigate();
  if (!thread || !projectId) return null;
  const close = () => navigate({ to: ".", search: ((prev: Record<string, unknown>) => ({ ...prev, thread: undefined })) as never, replace: true });
  return <ThreadDrawer key={`${thread.type}:${thread.id}`} projectId={projectId} type={thread.type} id={thread.id} onClose={close} />;
}

function ThreadDrawer({ projectId, type, id, onClose }: { projectId: string; type: RecordRef["entityType"]; id: string; onClose: () => void }) {
  const L = useLabels();
  const record = useQuery({
    queryKey: ["comment-record", projectId, type, id],
    queryFn: () => api.get<RecordRef>(`/projects/${projectId}/comments/record?entityType=${type}&entityId=${id}`),
  });
  return (
    <Drawer open onClose={onClose} title={record.data?.name ?? L(type)} subtitle={L(type)}>
      {record.isLoading ? <PageLoading /> : record.error ? <ErrorNote error={record.error} /> : <CommentsPanel projectId={projectId} entityType={type} entityId={id} />}
    </Drawer>
  );
}
