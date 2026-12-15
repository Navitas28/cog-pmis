import type { HelpChecklistStatus, HelpGuideSummary, HelpSearchHit } from "@pmis/shared";
import { Link } from "@tanstack/react-router";
import { ChevronRight, FileText, Search, SearchX, Users, X } from "lucide-react";
import { useDeferredValue, useMemo, useState } from "react";
import { Page } from "@/components/Page";
import { Card, CardBody, CardHeader, ErrorNote, Input, PageLoading, Spinner, StatTile } from "@/components/ui";
import { useMe } from "@/features/auth/session";
import { HelpUnavailable, pillLinkClass, STATUS_TILE, StatusBar, SUMMARY_ORDER } from "./components";
import { StatusLine, StepIdChip } from "./GuideButton";
import { countStatuses, groupGuidesByTrack, headingId, STATUS_TITLES, TRACK_SUBTITLES, TRACK_TITLES } from "./help-model";
import { isTestLead, SEARCH_MAX, SEARCH_MIN, useChecklist, useGuides, useHelpEnabled, useHelpSearch } from "./hooks";

/** /help: every guide by track, a search over all of them and the tester's own checklist progress. */
export function HelpPage() {
  const enabled = useHelpEnabled();
  const { data: me } = useMe();
  const guides = useGuides();
  const checklist = useChecklist();
  const [search, setSearch] = useState("");
  const query = useDeferredValue(search.trim());
  const searching = query.length >= SEARCH_MIN;

  const groups = useMemo(() => groupGuidesByTrack(guides.data ?? []), [guides.data]);
  const statusOf = useMemo(() => new Map(checklist.data?.entries.map((e) => [e.stepId, e.status])), [checklist.data]);

  if (!enabled) return <HelpUnavailable />;

  return (
    <Page
      title="Help"
      subtitle="Guides for testers: run the walkthrough step by step and record what passed, failed or was blocked."
      actions={
        isTestLead(me) && (
          <Link to="/help/team" className={pillLinkClass}>
            <Users className="size-4" /> Team progress
          </Link>
        )
      }
    >
      <div className="relative max-w-2xl">
        <Search className="pointer-events-none absolute left-4 top-1/2 size-4 -translate-y-1/2 text-muted" />
        <Input
          type="search"
          className="h-11 rounded-full pl-10 pr-10 [&::-webkit-search-cancel-button]:hidden"
          placeholder="Search all guides"
          aria-label="Search all guides"
          maxLength={SEARCH_MAX}
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          onKeyDown={(e) => e.key === "Escape" && setSearch("")}
        />
        {search && (
          <button
            type="button"
            onClick={() => setSearch("")}
            aria-label="Clear search"
            className="absolute right-2 top-1/2 grid size-7 -translate-y-1/2 place-items-center rounded-full text-muted hover:bg-slate-100 hover:text-ink"
          >
            <X className="size-4" />
          </button>
        )}
      </div>

      {searching ? (
        <SearchResults query={query} />
      ) : guides.isLoading ? (
        <PageLoading />
      ) : guides.error ? (
        <ErrorNote error={guides.error} />
      ) : (
        <>
          {checklist.data && <ProgressSummary entries={checklist.data.entries} />}
          {groups.map((g) => (
            <Card key={g.track}>
              <CardHeader title={TRACK_TITLES[g.track]} subtitle={TRACK_SUBTITLES[g.track]} />
              <CardBody className="pt-2">
                <ul className="grid gap-x-6 md:grid-cols-2">
                  {g.guides.map((guide) => (
                    <li key={guide.slug}>
                      <GuideRow guide={guide} status={guide.stepId ? (statusOf.get(guide.stepId) ?? "not_started") : null} />
                    </li>
                  ))}
                </ul>
              </CardBody>
            </Card>
          ))}
        </>
      )}
    </Page>
  );
}

function GuideRow({ guide, status }: { guide: HelpGuideSummary; status: HelpChecklistStatus | null }) {
  return (
    <Link to="/help/$slug" params={{ slug: guide.slug }} className="group -mx-3 flex items-center gap-3 rounded-xl px-3 py-2.5 transition-colors hover:bg-slate-50">
      {guide.stepId ? (
        <StepIdChip stepId={guide.stepId} />
      ) : (
        <span className="grid h-7 min-w-9 place-items-center rounded-lg bg-slate-100 text-slate-500">
          <FileText className="size-4" />
        </span>
      )}
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[0.9375rem] font-medium text-ink group-hover:text-brand-700">{guide.title}</span>
        {status && <StatusLine status={status} />}
      </span>
      <ChevronRight className="size-4 shrink-0 text-slate-300 group-hover:text-brand-600" />
    </Link>
  );
}

/** The tester's own progress over every step: a tile per status and one bar. */
export function ProgressSummary({ entries }: { entries: { status: HelpChecklistStatus }[] }) {
  const counts = countStatuses(entries);
  const done = counts.passed + counts.failed + counts.blocked;
  return (
    <Card>
      <CardHeader title="Your test progress" subtitle={`${done} of ${entries.length} steps checked`} />
      <CardBody className="space-y-5 pt-2">
        <StatusBar counts={counts} />
        <div className="grid grid-cols-2 gap-4 lg:grid-cols-4" data-testid="help-progress">
          {SUMMARY_ORDER.map((s) => (
            <StatTile key={s} label={STATUS_TITLES[s]} value={counts[s]} tone={STATUS_TILE[s]} valueTone={s === "passed" ? "ok" : s === "failed" ? "bad" : s === "blocked" ? "warn" : undefined} />
          ))}
        </div>
      </CardBody>
    </Card>
  );
}

function SearchResults({ query }: { query: string }) {
  const hits = useHelpSearch(query);
  return (
    <Card>
      <CardHeader
        title="Search results"
        subtitle={hits.data ? (hits.data.length === 0 ? `Nothing found for "${query}"` : `${hits.data.length === 1 ? "1 match" : `${hits.data.length} matches`} for "${query}"`) : `Searching for "${query}"`}
        actions={hits.isFetching ? <Spinner className="size-4" /> : undefined}
      />
      <CardBody className="pt-2">
        {hits.error ? (
          <ErrorNote error={hits.error} />
        ) : hits.data && hits.data.length === 0 ? (
          <div className="flex items-center gap-3 rounded-xl border border-dashed border-line px-5 py-6 text-sm text-muted">
            <SearchX className="size-5 text-slate-400" /> Try another word, or a step number such as 05.
          </div>
        ) : (
          <ul className="divide-y divide-line">
            {hits.data?.map((hit, i) => (
              <li key={`${hit.slug}-${hit.section ?? ""}-${i}`}>
                <SearchHitRow hit={hit} />
              </li>
            ))}
          </ul>
        )}
      </CardBody>
    </Card>
  );
}

function SearchHitRow({ hit }: { hit: HelpSearchHit }) {
  return (
    <Link to="/help/$slug" params={{ slug: hit.slug }} hash={hit.section ? headingId(hit.section) : undefined} className="group -mx-3 flex items-start gap-3 rounded-xl px-3 py-3.5 transition-colors hover:bg-slate-50">
      {hit.stepId ? (
        <StepIdChip stepId={hit.stepId} />
      ) : (
        <span className="grid h-7 min-w-9 place-items-center rounded-lg bg-slate-100 text-slate-500">
          <FileText className="size-4" />
        </span>
      )}
      <span className="min-w-0 flex-1">
        <span className="flex flex-wrap items-baseline gap-x-2">
          <span className="font-medium text-ink group-hover:text-brand-700">{hit.title}</span>
          {hit.section && <span className="text-[0.8125rem] text-muted">{hit.section}</span>}
        </span>
        <span className="mt-1 line-clamp-2 block text-sm text-muted">{hit.excerpt}</span>
      </span>
      <ChevronRight className="mt-1 size-4 shrink-0 text-slate-300 group-hover:text-brand-600" />
    </Link>
  );
}
