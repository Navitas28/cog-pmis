import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import type { NotificationKind } from "@pmis/shared";
import { AtSign, Bell, CalendarClock, CheckCheck, FileCheck, FileCheck2, Landmark, ListTodo, Settings2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useToast } from "@/components/overlay";
import { Spinner } from "@/components/ui";
import { api } from "@/lib/api";
import { cn } from "@/lib/cn";
import { formatDateTime, formatTimeAgo } from "@/lib/format";
import { inSentence, useLabels } from "@/lib/labels";
import { useGoTo } from "./hooks";
import { notificationTarget } from "./records";
import type { NotificationPage, NotificationView } from "./types";

/** How often the unread count is fetched again while the app is open. */
const POLL_MS = 30_000;

const KIND_ICON: Record<NotificationKind, typeof Bell> = {
  mention: AtSign,
  task_assigned: ListTodo,
  task_reminder: CalendarClock,
  gst_lookup_done: FileCheck2,
  statutory_document_submitted: Landmark,
  statutory_document_reviewed: FileCheck,
  statutory_approved: Landmark,
};

export function useUnreadCount() {
  return useQuery({
    queryKey: ["notifications", "unread-count"],
    queryFn: () => api.get<{ count: number }>("/notifications/unread-count"),
    refetchInterval: POLL_MS,
    refetchIntervalInBackground: false,
  });
}

/** Marks notifications read: one by id, or all. Refreshes the bell and the inbox. */
export function useMarkRead() {
  const qc = useQueryClient();
  const toast = useToast();
  const refresh = () => qc.invalidateQueries({ queryKey: ["notifications"] });
  const one = useMutation({ mutationFn: (id: string) => api.post<NotificationView>(`/notifications/${id}/read`), onSuccess: refresh, onError: (e) => toast("error", e.message) });
  const all = useMutation({ mutationFn: () => api.post<{ marked: number }>("/notifications/read-all"), onSuccess: refresh, onError: (e) => toast("error", e.message) });
  return { one, all };
}

/** One notification in a list: what happened, where, when, and a dot while unread. */
export function NotificationItem({ n, onOpen, compact }: { n: NotificationView; onOpen: (n: NotificationView) => void; compact?: boolean }) {
  const Icon = KIND_ICON[n.kind] ?? Bell;
  return (
    <button
      type="button"
      onClick={() => onOpen(n)}
      aria-label={`${n.read ? "" : "Unread: "}${n.title}`}
      className={cn("flex w-full items-start gap-3 rounded-xl text-left transition-colors hover:bg-slate-50", compact ? "px-3 py-3" : "px-4 py-4", !n.read && "bg-brand-50/50")}
    >
      <span className={cn("grid size-9 shrink-0 place-items-center rounded-full", n.kind === "task_reminder" ? "bg-red-50 text-bad" : n.kind === "statutory_approved" ? "bg-green-50 text-ok" : "bg-brand-100 text-brand-600")}>
        <Icon className="size-4" />
      </span>
      <span className="min-w-0 flex-1">
        <span className={cn("block text-sm text-ink", !n.read && "font-semibold", compact && "line-clamp-2")}>{n.title}</span>
        {n.body && <span className={cn("mt-0.5 block whitespace-pre-line text-[0.8125rem] text-muted", compact ? "line-clamp-2" : "line-clamp-3")}>{n.body}</span>}
        <span className="mt-1 block text-[0.8125rem] text-muted">
          {[n.projectName, formatTimeAgo(n.createdAt)].filter(Boolean).join(" · ")}
          <span className="sr-only"> ({formatDateTime(n.createdAt)})</span>
        </span>
      </span>
      {!n.read && <span className="mt-1.5 size-2 shrink-0 rounded-full bg-brand-600" aria-hidden />}
    </button>
  );
}

/** Marks a notification read and goes to what it is about. */
export function useOpenNotification() {
  const goTo = useGoTo();
  const { one } = useMarkRead();
  return (n: NotificationView) => {
    if (!n.read) one.mutate(n.id);
    void goTo(notificationTarget(n));
  };
}

/** The bell in the page header: unread count, polled, and a panel of the latest notifications. */
export function NotificationBell() {
  const L = useLabels();
  const unread = useUnreadCount();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const count = unread.data?.count ?? 0;

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => ref.current && !ref.current.contains(e.target as Node) && setOpen(false);
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-label={count ? `${L("notification", "many")}: ${count} unread` : L("notification", "many")}
        aria-expanded={open}
        aria-haspopup="dialog"
        className={cn(
          "relative grid size-11 place-items-center rounded-full border border-line bg-white text-slate-600 transition-colors hover:border-brand-200 hover:text-brand-600",
          open && "border-brand-200 text-brand-600",
        )}
      >
        <Bell className="size-5" strokeWidth={1.75} />
        {count > 0 && (
          <span
            className="tabular absolute -right-1 -top-1 grid h-5 min-w-5 place-items-center rounded-full bg-brand-600 px-1 text-[0.6875rem] font-semibold leading-none text-white ring-2 ring-white"
            data-testid="unread-count"
          >
            {count > 99 ? "99+" : count}
          </span>
        )}
      </button>
      {open && <BellPanel onClose={() => setOpen(false)} unread={count} />}
    </div>
  );
}

function BellPanel({ onClose, unread }: { onClose: () => void; unread: number }) {
  const L = useLabels();
  const recent = useQuery({ queryKey: ["notifications", "recent"], queryFn: () => api.get<NotificationPage>("/notifications?limit=8") });
  const { all } = useMarkRead();
  const openOne = useOpenNotification();
  return (
    <div
      role="dialog"
      aria-label={L("notification", "many")}
      className="absolute right-0 top-full z-30 mt-2 w-[25rem] overflow-hidden rounded-2xl border border-line bg-white shadow-xl shadow-slate-900/10"
    >
      <div className="flex items-center justify-between gap-3 border-b border-line px-5 py-3.5">
        <p className="font-semibold text-ink">{L("notification", "many")}</p>
        <button
          type="button"
          disabled={!unread || all.isPending}
          onClick={() => all.mutate()}
          className="inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[0.8125rem] font-medium text-brand-600 hover:bg-brand-50 disabled:cursor-default disabled:text-slate-400 disabled:hover:bg-transparent"
        >
          <CheckCheck className="size-4" /> Mark all read
        </button>
      </div>
      <div className="max-h-[26rem] overflow-y-auto p-1.5">
        {recent.isLoading ? (
          <div className="grid h-24 place-items-center">
            <Spinner />
          </div>
        ) : !recent.data?.items.length ? (
          <p className="px-4 py-8 text-center text-sm text-muted">Nothing yet. Mentions and {inSentence(L("task", "many"))} for you show here.</p>
        ) : (
          recent.data.items.map((n) => (
            <NotificationItem
              key={n.id}
              n={n}
              compact
              onOpen={(x) => {
                onClose();
                openOne(x);
              }}
            />
          ))
        )}
      </div>
      <div className="flex items-center justify-between border-t border-line px-5 py-3">
        <Link to="/notifications" onClick={onClose} className="text-sm font-medium text-brand-600 hover:underline">
          See all
        </Link>
        <Link to="/notifications/preferences" onClick={onClose} className="inline-flex items-center gap-1.5 text-sm text-muted hover:text-ink">
          <Settings2 className="size-4" /> Email settings
        </Link>
      </div>
    </div>
  );
}
