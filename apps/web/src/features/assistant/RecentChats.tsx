import type { AssistantConversation } from "@pmis/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { History, MessageSquare, Trash2 } from "lucide-react";
import { useEffect, useState } from "react";
import { MenuButton } from "@/components/menu";
import { Modal, useToast } from "@/components/overlay";
import { Button } from "@/components/ui";
import { api } from "@/lib/api";
import { cn } from "@/lib/cn";
import { formatDateTime } from "@/lib/format";
import { forgetConversation, openConversation, useChat } from "./chat-store";

const KEY = ["assistant", "conversations"] as const;
const IN_MENU = 10;

/** The person's own conversations (ADR 0045), refreshed whenever the open chat gets an answer. */
function useConversations() {
  const { conversationId, messages, busy } = useChat();
  const q = useQuery({ queryKey: KEY, queryFn: () => api.get<AssistantConversation[]>("/assistant/conversations") });
  const { refetch } = q;
  useEffect(() => {
    if (!busy) void refetch();
  }, [conversationId, messages.length, busy, refetch]);
  return q;
}

function useOpen() {
  const toast = useToast();
  return (id: string) => void openConversation(id).catch((e: Error) => toast("error", e.message));
}

/** The list beside the chat on the Cortex Analyst page: open a chat again, or delete it. */
export function RecentChats({ className }: { className?: string }) {
  const { data } = useConversations();
  const { conversationId } = useChat();
  const open = useOpen();
  const qc = useQueryClient();
  const [deleting, setDeleting] = useState<AssistantConversation | null>(null);
  const remove = useMutation({
    mutationFn: (c: AssistantConversation) => api.del(`/assistant/conversations/${c.id}`),
    onSuccess: (_, c) => {
      forgetConversation(c.id);
      setDeleting(null);
      void qc.invalidateQueries({ queryKey: KEY });
    },
  });
  return (
    <nav aria-label="Recent chats" className={cn("flex min-h-0 flex-col", className)}>
      <p className="px-2 pb-2 text-xs font-semibold uppercase tracking-wide text-muted">Recent chats</p>
      {data?.length ? (
        <ul className="min-h-0 flex-1 space-y-0.5 overflow-y-auto">
          {data.map((c) => (
            <li key={c.id} className="group flex items-center gap-1">
              <button
                type="button"
                aria-current={c.id === conversationId ? "true" : undefined}
                onClick={() => open(c.id)}
                className={cn("min-w-0 flex-1 rounded-lg px-2 py-1.5 text-left hover:bg-slate-100", c.id === conversationId && "bg-brand-50 text-brand-700")}
              >
                <span className="block truncate text-sm">{c.title}</span>
                <span className="block text-xs text-muted">{formatDateTime(c.lastQuestionAt)}</span>
              </button>
              <button type="button" aria-label={`Delete chat: ${c.title}`} title="Delete chat" onClick={() => setDeleting(c)} className="grid size-8 shrink-0 place-items-center rounded-lg text-slate-400 opacity-0 hover:bg-slate-100 hover:text-bad focus:opacity-100 group-hover:opacity-100">
                <Trash2 className="size-4" />
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="px-2 text-sm text-muted">Your chats show up here, kept for 90 days after their last question.</p>
      )}
      <Modal
        open={!!deleting}
        onClose={() => setDeleting(null)}
        title="Delete this chat?"
        subtitle={deleting?.title}
        footer={
          <>
            <Button variant="ghost" onClick={() => setDeleting(null)}>Cancel</Button>
            <Button variant="danger" loading={remove.isPending} onClick={() => deleting && remove.mutate(deleting)}>Delete chat</Button>
          </>
        }
      >
        <p className="text-sm text-muted">Its questions and answers are removed for good.</p>
      </Modal>
    </nav>
  );
}

/** The floating window's short list: the latest chats, opened again from a menu. */
export function RecentChatsMenu() {
  const { data } = useConversations();
  const open = useOpen();
  if (!data?.length) return null;
  return <MenuButton label="Recent" icon={History} items={data.slice(0, IN_MENU).map((c) => ({ label: c.title, icon: MessageSquare, onSelect: () => open(c.id) }))} />;
}
