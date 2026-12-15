import type { HelpChecklistEntry, HelpTeamProgress } from "@pmis/shared";
import { Link, useNavigate } from "@tanstack/react-router";
import { BookOpen, Users } from "lucide-react";
import { useMemo } from "react";
import { Page } from "@/components/Page";
import { Card, CardBody, CardHeader, EmptyState, ErrorNote, PageLoading } from "@/components/ui";
import { useMe } from "@/features/auth/session";
import { cn } from "@/lib/cn";
import { formatDateTime } from "@/lib/format";
import { useRoleLabel } from "@/lib/labels";
import { HelpUnavailable, pillLinkClass, StatusBar, StatusLegend } from "./components";
import { countStatuses, STATUS_STYLE, STATUS_TITLES } from "./help-model";
import { isTestLead, useGuides, useTeamProgress } from "./hooks";

/** /help/team: the test lead view (admins of a test company): every tester's result on every step. */
export function TeamProgressPage() {
  const { data: me } = useMe();
  const team = useTeamProgress();
  if (!isTestLead(me)) return me?.tenant?.test ? <NotTestLead /> : <HelpUnavailable />;
  return (
    <Page
      title="Team progress"
      subtitle="Every tester's result on every walkthrough step. Point at a square for the note."
      actions={
        <Link to="/help" className={pillLinkClass}>
          <BookOpen className="size-4" /> All guides
        </Link>
      }
      wide
    >
      {team.isLoading ? <PageLoading /> : team.error ? <ErrorNote error={team.error} /> : team.data && <TeamGrid team={team.data} />}
    </Page>
  );
}

function NotTestLead() {
  return (
    <Page title="Team progress">
      <EmptyState icon={Users} title="Only admins see the team's progress" body="Sign in as the test company's admin to see every tester's results." />
    </Page>
  );
}

export function TeamGrid({ team }: { team: HelpTeamProgress }) {
  const guides = useGuides();
  const roleLabel = useRoleLabel();
  const navigate = useNavigate();
  const guideOf = useMemo(() => new Map(guides.data?.filter((g) => g.stepId).map((g) => [g.stepId!, g])), [guides.data]);
  const testers = team.testers.map((t) => ({ ...t, byStep: new Map(t.entries.map((e) => [e.stepId, e])) }));

  if (team.testers.length === 0) {
    return <EmptyState icon={Users} title="No testers yet" body="Testers appear here once they are users of this company." />;
  }

  const cellTitle = (stepId: string, entry: HelpChecklistEntry | undefined) => {
    const lines = [`Step ${stepId}${guideOf.get(stepId) ? `: ${guideOf.get(stepId)!.title}` : ""}`, STATUS_TITLES[entry?.status ?? "not_started"]];
    if (entry?.note) lines.push(entry.note);
    if (entry?.updatedAt && entry.status !== "not_started") lines.push(`Saved ${formatDateTime(entry.updatedAt)}`);
    return lines.join("\n");
  };

  return (
    <Card>
      <CardHeader title={team.testers.length === 1 ? "1 tester" : `${team.testers.length} testers`} subtitle={`${team.stepIds.length} steps`} actions={<StatusLegend />} />
      <CardBody className="pt-2">
        <div className="overflow-x-auto rounded-xl border border-line">
          <table className="border-separate border-spacing-0 text-sm" data-testid="team-grid">
            <thead>
              <tr className="bg-slate-50 text-[0.8125rem] text-muted">
                <th scope="col" className="sticky left-0 z-[1] min-w-[13rem] border-b border-r border-line bg-slate-50 px-4 py-2.5 text-left font-semibold">
                  Tester
                </th>
                <th scope="col" className="min-w-[11.5rem] border-b border-line px-4 py-2.5 text-left font-semibold">
                  Progress
                </th>
                {team.stepIds.map((id) => (
                  <th key={id} scope="col" className="border-b border-line px-0.5 py-2.5 text-center font-semibold" title={guideOf.get(id)?.title}>
                    <Link to="/help/$slug" params={{ slug: guideOf.get(id)?.slug ?? id }} disabled={!guideOf.get(id)} className="tabular block w-7 text-[0.75rem] hover:text-brand-700">
                      {id}
                    </Link>
                  </th>
                ))}
                <th aria-hidden className="w-full border-b border-line" />
              </tr>
            </thead>
            <tbody>
              {testers.map((t) => {
                const counts = countStatuses(team.stepIds.map((id) => t.byStep.get(id) ?? { status: "not_started" as const }));
                const done = counts.passed + counts.failed + counts.blocked;
                return (
                  <tr key={t.identityId} className="group">
                    <th scope="row" className="sticky left-0 z-[1] border-b border-r border-line bg-white px-4 py-3 text-left font-normal group-last:border-b-0 group-hover:bg-slate-50">
                      <span className="block truncate font-medium text-ink">{t.name}</span>
                      <span className="block truncate text-[0.8125rem] text-muted">{roleLabel(t.role)}</span>
                    </th>
                    <td className="border-b border-line px-4 py-3 group-last:border-b-0 group-hover:bg-slate-50">
                      <StatusBar counts={counts} className="h-2" />
                      <span className="tabular mt-1.5 block whitespace-nowrap text-[0.8125rem] text-muted">
                        {done} of {team.stepIds.length}
                        {counts.failed > 0 && <span className="text-bad">, {counts.failed} failed</span>}
                        {counts.blocked > 0 && <span className="text-warn">, {counts.blocked} blocked</span>}
                      </span>
                    </td>
                    {team.stepIds.map((id) => {
                      const entry = t.byStep.get(id);
                      const status = entry?.status ?? "not_started";
                      const slug = guideOf.get(id)?.slug;
                      return (
                        <td key={id} className="border-b border-line px-0.5 py-3 text-center group-last:border-b-0 group-hover:bg-slate-50">
                          <button
                            type="button"
                            title={cellTitle(id, entry)}
                            aria-label={`${t.name}, step ${id}: ${STATUS_TITLES[status]}${entry?.note ? `. ${entry.note}` : ""}`}
                            onClick={() => slug && void navigate({ to: "/help/$slug", params: { slug } })}
                            className={cn(
                              "relative mx-auto block size-6 rounded-md transition-transform hover:scale-110 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-brand-500",
                              STATUS_STYLE[status].cell,
                              status === "not_started" && "ring-1 ring-inset ring-slate-200",
                            )}
                          >
                            {entry?.note && <span className={cn("absolute right-0.5 top-0.5 size-1.5 rounded-full", status === "not_started" ? "bg-slate-400" : "bg-white/90")} aria-hidden />}
                          </button>
                        </td>
                      );
                    })}
                    <td aria-hidden className="border-b border-line group-last:border-b-0 group-hover:bg-slate-50" />
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <p className="mt-3 text-[0.8125rem] text-muted">A white dot marks a result with a note.</p>
      </CardBody>
    </Card>
  );
}
