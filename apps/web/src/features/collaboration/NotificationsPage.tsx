import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useParams } from "@tanstack/react-router";
import { NOTIFICATION_KINDS, type NotificationKind } from "@pmis/shared";
import { Bell, CheckCheck, Settings2 } from "lucide-react";
import { useEffect, useState } from "react";
import { Page } from "@/components/Page";
import { useToast } from "@/components/overlay";
import { Button, Card, CardBody, CardHeader, EmptyState, ErrorNote, PageLoading, Segmented } from "@/components/ui";
import { api } from "@/lib/api";
import { cn } from "@/lib/cn";
import { inSentence, useLabels } from "@/lib/labels";
import { useCollaborationRefresh, useGoTo } from "./hooks";
import { NotificationItem, useMarkRead, useOpenNotification } from "./notifications-ui";
import { notificationTarget } from "./records";
import type { NotificationPage, NotificationPreferencesView, NotificationView } from "./types";

/** Every notification of the signed-in person, newest first, a page at a time. */
export function NotificationsPage() {
  const L = useLabels();
  const [filter, setFilter] = useState<"all" | "unread">("all");
  const list = useInfiniteQuery({
    queryKey: ["notifications", "inbox", filter],
    queryFn: ({ pageParam }) => api.get<NotificationPage>(`/notifications?limit=30${filter === "unread" ? "&unread=true" : ""}${pageParam ? `&before=${encodeURIComponent(pageParam)}` : ""}`),
    initialPageParam: "",
    getNextPageParam: (last) => last.next ?? undefined,
  });
  const { all } = useMarkRead();
  const openOne = useOpenNotification();
  const items = list.data?.pages.flatMap((p) => p.items) ?? [];
  const unread = list.data?.pages[0]?.unreadCount ?? 0;

  return (
    <Page
      title={L("notification", "many")}
      subtitle={`Mentions in ${inSentence(L("comment", "many"))}, ${inSentence(L("task", "many"))} given to you and reminders of overdue ones.`}
      actions={
        <Link
          to="/notifications/preferences"
          className="inline-flex h-10 items-center gap-2 rounded-full border border-line bg-white px-4 text-[0.9375rem] font-medium text-brand-600 hover:border-brand-200 hover:bg-brand-50"
        >
          <Settings2 className="size-4" /> Email settings
        </Link>
      }
    >
      <Card className="max-w-4xl">
        <CardHeader
          title={unread ? `${unread} unread` : "All read"}
          actions={
            <>
              <Segmented
                value={filter}
                onChange={setFilter}
                options={[
                  { value: "all", label: "All" },
                  { value: "unread", label: "Unread" },
                ]}
              />
              <Button variant="pill" size="sm" disabled={!unread} loading={all.isPending} onClick={() => all.mutate()}>
                <CheckCheck className="size-4" /> Mark all read
              </Button>
            </>
          }
        />
        <CardBody className="pt-2">
          {list.isLoading ? (
            <PageLoading />
          ) : list.error ? (
            <ErrorNote error={list.error} />
          ) : items.length === 0 ? (
            <EmptyState
              icon={Bell}
              title={filter === "unread" ? "Nothing unread" : `No ${inSentence(L("notification", "many"))} yet`}
              body={`When someone mentions you or gives you a ${inSentence(L("task"))}, it shows here.`}
            />
          ) : (
            <div className="space-y-1" role="list" aria-label={L("notification", "many")}>
              {items.map((n) => (
                <div role="listitem" key={n.id}>
                  <NotificationItem n={n} onOpen={openOne} />
                </div>
              ))}
              {list.hasNextPage && (
                <div className="pt-4 text-center">
                  <Button variant="pill" size="sm" loading={list.isFetchingNextPage} onClick={() => list.fetchNextPage()}>
                    Show older
                  </Button>
                </div>
              )}
            </div>
          )}
        </CardBody>
      </Card>
    </Page>
  );
}

/**
 * `/notifications/<id>`, the link in every notification email (ADR 0022): marks the notification read and goes to what
 * it is about, replacing itself in the history.
 */
export function OpenNotificationPage() {
  const { notificationId } = useParams({ strict: false }) as { notificationId: string };
  const goTo = useGoTo();
  const read = useMutation({ mutationFn: () => api.post<NotificationView>(`/notifications/${notificationId}/read`) });
  const refresh = useCollaborationRefresh();
  const L = useLabels();
  const { mutate } = read;
  useEffect(() => {
    mutate(undefined, {
      onSuccess: (n) => {
        void refresh();
        void goTo(notificationTarget(n), true);
      },
    });
  }, [mutate, goTo, refresh, notificationId]);
  if (read.error)
    return (
      <Page title={`${L("notification")} not found`}>
        <div className="max-w-2xl space-y-4">
          <ErrorNote error={read.error} />
          <Link to="/notifications" className="text-sm font-medium text-brand-600 hover:underline">
            {`All ${inSentence(L("notification", "many"))}`}
          </Link>
        </div>
      </Page>
    );
  return <PageLoading />;
}

/** Per kind, a sentence for the settings screen. */
const KIND_TEXT: Record<NotificationKind, (L: ReturnType<typeof useLabels>) => { title: string; body: string }> = {
  mention: (L) => ({ title: "Mentions", body: `Someone mentions you in a ${inSentence(L("comment"))}.` }),
  task_assigned: (L) => ({ title: `${L("task", "many")} given to you`, body: `Someone gives you a ${inSentence(L("task"))}, or a ${inSentence(L("task"))} is passed on to you.` }),
  task_reminder: (L) => ({ title: "Overdue reminders", body: `Once a day while a ${inSentence(L("task"))} of yours is past its due date.` }),
  gst_lookup_done: (L) => ({ title: `GST details of imported ${L("party", "many")}`, body: `The GST details of an imported file's ${inSentence(L("party", "many"))} have been fetched, with any that are unknown or not active.` }),
  statutory_document_submitted: (L) => ({ title: `${L("statutory_document", "many")} to verify`, body: `Someone uploads a ${inSentence(L("statutory_document"))} you may verify.` }),
  statutory_document_reviewed: (L) => ({ title: `Your ${inSentence(L("statutory_document", "many"))} reviewed`, body: `A ${inSentence(L("statutory_document"))} you uploaded is verified or rejected.` }),
  statutory_approved: (L) => ({ title: `${L("statutory_approval", "many")} granted`, body: `A ${inSentence(L("statutory_approval"))} of your project is approved by the ${inSentence(L("authority"))}.` }),
};

type Choice = "default" | "on" | "off";

/** The signed-in person's own email choices per kind, over the company's default. In-app notifications always show. */
export function NotificationPreferencesPage() {
  const L = useLabels();
  const toast = useToast();
  const qc = useQueryClient();
  const prefs = useQuery({ queryKey: ["notifications", "preferences"], queryFn: () => api.get<NotificationPreferencesView>("/notifications/preferences") });
  const save = useMutation({
    mutationFn: (email: Partial<Record<NotificationKind, boolean>>) => api.put<NotificationPreferencesView>("/notifications/preferences", { email }),
    onSuccess: (saved) => {
      qc.setQueryData(["notifications", "preferences"], saved);
      toast("ok", "Email settings saved");
    },
    onError: (e) => toast("error", e.message),
  });

  const title = "Email settings";
  const subtitle = `Which ${inSentence(L("notification", "many"))} also reach you by email. Every one always shows in the app.`;
  if (prefs.isLoading || prefs.error)
    return (
      <Page title={title} subtitle={subtitle}>
        {prefs.error ? <ErrorNote error={prefs.error} /> : <PageLoading />}
      </Page>
    );
  const { own, tenantDefault } = prefs.data!;
  const choiceOf = (k: NotificationKind): Choice => (own.email[k] === undefined ? "default" : own.email[k] ? "on" : "off");
  const set = (k: NotificationKind, c: Choice) => {
    const email = { ...own.email };
    if (c === "default") delete email[k];
    else email[k] = c === "on";
    save.mutate(email);
  };

  return (
    <Page title={title} subtitle={subtitle}>
      <Card className="max-w-4xl">
        <CardHeader title={`Email me when`} subtitle={`"${L("tenant")} default" follows what your ${inSentence(L("tenant"))} has set, and changes when they change it.`} />
        <CardBody className="pt-2">
          <ul className="divide-y divide-line rounded-xl border border-line">
            {NOTIFICATION_KINDS.map((k) => {
              const text = KIND_TEXT[k](L);
              const choice = choiceOf(k);
              const effective = choice === "default" ? tenantDefault[k] : choice === "on";
              return (
                <li key={k} className="flex flex-wrap items-center gap-4 px-5 py-4" aria-label={text.title}>
                  <div className="min-w-0 flex-1">
                    <p className="font-medium text-ink">{text.title}</p>
                    <p className="mt-0.5 text-[0.8125rem] text-muted">{text.body}</p>
                    <p className={cn("mt-1 text-[0.8125rem]", effective ? "text-ok" : "text-muted")}>{effective ? "You get an email" : "In the app only"}</p>
                  </div>
                  {/* One change at a time: each save sends every choice, so the next waits for this one's answer. */}
                  <div className={cn(save.isPending && "pointer-events-none opacity-60")} aria-busy={save.isPending}>
                    <Segmented
                      value={choice}
                      onChange={(c) => set(k, c)}
                      options={[
                        { value: "default", label: `${L("tenant")} default (${tenantDefault[k] ? "email" : "no email"})` },
                        { value: "on", label: "Email" },
                        { value: "off", label: "No email" },
                      ]}
                    />
                  </div>
                </li>
              );
            })}
          </ul>
        </CardBody>
      </Card>
    </Page>
  );
}
