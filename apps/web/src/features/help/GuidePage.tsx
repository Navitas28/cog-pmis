import type { HelpGuide, HelpGuideSummary, HelpSample } from "@pmis/shared";
import { Link, useLocation, useParams } from "@tanstack/react-router";
import { ArrowLeft, ArrowRight, BookOpen, Download, FileSpreadsheet, FileText, SearchX } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { Page } from "@/components/Page";
import { useToast } from "@/components/overlay";
import { Card, CardBody, EmptyState, ErrorNote, PageLoading } from "@/components/ui";
import { ApiError, downloadFile } from "@/lib/api";
import { cn } from "@/lib/cn";
import { ChecklistControl } from "./ChecklistControl";
import { HelpUnavailable, pillLinkClass } from "./components";
import { StepIdChip } from "./GuideButton";
import { GuideMarkdown } from "./GuideMarkdown";
import { headingId, stepNeighbours, TRACK_TITLES } from "./help-model";
import { useChecklist, useGuide, useGuides, useHelpEnabled, useHelpSamples } from "./hooks";

/** /help/$slug: one guide, with the tester's result for a step, the sample files it uses and the steps around it. */
export function GuidePage() {
  const { slug } = useParams({ from: "/app/help/$slug" });
  const enabled = useHelpEnabled();
  const guide = useGuide(slug);
  const guides = useGuides();
  const hash = useLocation({ select: (l) => l.hash });

  // A link to a section (search results, a link between guides) lands on it once the guide has loaded.
  useEffect(() => {
    if (!guide.data || !hash) return;
    document.getElementById(decodeURIComponent(hash))?.scrollIntoView({ block: "start" });
  }, [guide.data, hash]);

  if (!enabled) return <HelpUnavailable />;
  if (guide.isLoading) {
    return (
      <Page title="Guide" actions={<AllGuidesLink />}>
        <PageLoading />
      </Page>
    );
  }
  if (guide.error || !guide.data) {
    const missing = guide.error instanceof ApiError && guide.error.status === 404;
    return (
      <Page title="Guide" actions={<AllGuidesLink />}>
        {missing ? <EmptyState icon={SearchX} title="This guide does not exist" body="It may have been renamed or retired. Find it from all guides." /> : <ErrorNote error={guide.error} />}
      </Page>
    );
  }
  return <GuideView guide={guide.data} guides={guides.data ?? []} />;
}

function AllGuidesLink() {
  return (
    <Link to="/help" className={pillLinkClass}>
      <BookOpen className="size-4" /> All guides
    </Link>
  );
}

function GuideView({ guide, guides }: { guide: HelpGuide; guides: HelpGuideSummary[] }) {
  const checklist = useChecklist();
  const samples = useHelpSamples();
  const knownSlugs = useMemo(() => (guides.length ? new Set(guides.map((g) => g.slug)) : undefined), [guides]);
  const { prev, next } = stepNeighbours(guides, guide.slug);
  const used = samples.data?.filter((s) => s.usedBy.includes(guide.slug)) ?? [];
  const sections = useMemo(() => [...guide.markdown.matchAll(/^## +(.+?)\s*$/gm)].map((m) => m[1]!.replace(/[`*_]/g, "")), [guide.markdown]);
  const entry = guide.stepId ? checklist.data?.entries.find((e) => e.stepId === guide.stepId) : undefined;

  return (
    <Page
      title={guide.title}
      titleAside={guide.stepId ? <StepIdChip stepId={guide.stepId} /> : undefined}
      subtitle={guide.stepId ? `${TRACK_TITLES[guide.track]}, step ${guide.stepId}` : TRACK_TITLES[guide.track]}
      actions={<AllGuidesLink />}
    >
      <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-[minmax(0,1fr)_20rem]">
        <div className="min-w-0 space-y-6">
          <Card>
            <article className="px-8 py-7">
              <GuideMarkdown markdown={guide.markdown} guide={guide} knownSlugs={knownSlugs} />
            </article>
          </Card>
          {(prev || next) && (
            <nav aria-label="Steps" className="grid gap-4 sm:grid-cols-2">
              {prev ? <StepLink guide={prev} direction="prev" /> : <span />}
              {next && <StepLink guide={next} direction="next" />}
            </nav>
          )}
        </div>

        <aside className="space-y-6 lg:sticky lg:top-[6.75rem]">
          {guide.stepId && checklist.data && <ChecklistControl key={guide.stepId} stepId={guide.stepId} entry={entry} />}
          {checklist.error && <ErrorNote error={checklist.error} compact />}
          {used.length > 0 && <SampleFiles samples={used} />}
          {sections.length > 1 && (
            <Card>
              <CardBody className="px-5 pb-4 pt-5">
                <p className="mb-2 font-semibold text-ink">On this page</p>
                <ul className="space-y-0.5">
                  {sections.map((s) => (
                    <li key={s}>
                      <a href={`#${headingId(s)}`} className="block truncate rounded-lg px-2 py-1.5 text-sm text-muted hover:bg-slate-50 hover:text-brand-700">
                        {s}
                      </a>
                    </li>
                  ))}
                </ul>
              </CardBody>
            </Card>
          )}
        </aside>
      </div>
    </Page>
  );
}

function StepLink({ guide, direction }: { guide: HelpGuideSummary; direction: "prev" | "next" }) {
  const Arrow = direction === "prev" ? ArrowLeft : ArrowRight;
  return (
    <Link
      to="/help/$slug"
      params={{ slug: guide.slug }}
      className={cn(
        "group flex items-center gap-4 rounded-xl border border-line bg-white px-5 py-4 transition-colors hover:border-brand-200 hover:bg-brand-50/40",
        direction === "next" && "flex-row-reverse text-right sm:col-start-2",
      )}
    >
      <Arrow className="size-5 shrink-0 text-slate-400 group-hover:text-brand-600" />
      <span className="min-w-0 flex-1">
        <span className="block text-[0.8125rem] text-muted">{direction === "prev" ? "Previous step" : "Next step"}</span>
        <span className="block truncate font-medium text-ink group-hover:text-brand-700">
          {guide.stepId} · {guide.title}
        </span>
      </span>
    </Link>
  );
}

function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/** The sample files this guide uses, each with a download (help/samples/:name). */
function SampleFiles({ samples }: { samples: HelpSample[] }) {
  const toast = useToast();
  const [busy, setBusy] = useState<string | null>(null);
  const download = async (name: string) => {
    setBusy(name);
    try {
      await downloadFile(`/help/samples/${encodeURIComponent(name)}`, name);
    } catch (e) {
      toast("error", e instanceof Error ? e.message : "Could not download the file");
    } finally {
      setBusy(null);
    }
  };
  return (
    <Card>
      <CardBody className="px-5 pb-4 pt-5">
        <p className="font-semibold text-ink">Sample files</p>
        <p className="mt-0.5 text-[0.8125rem] text-muted">The files this guide uses.</p>
        <ul className="mt-3 space-y-1">
          {samples.map((s) => {
            const Icon = /\.(xlsx?|csv)$/i.test(s.name) ? FileSpreadsheet : FileText;
            return (
              <li key={s.name}>
                <button
                  type="button"
                  onClick={() => void download(s.name)}
                  disabled={busy === s.name}
                  title={`Download ${s.name}`}
                  className="group -mx-2 flex w-[calc(100%+1rem)] items-start gap-3 rounded-xl px-2 py-2 text-left transition-colors hover:bg-slate-50 disabled:opacity-60"
                >
                  <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-brand-50 text-brand-600">
                    <Icon className="size-4" />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-medium text-ink">{s.name}</span>
                    <span className="line-clamp-2 block text-[0.8125rem] text-muted">
                      {formatSize(s.sizeBytes)}
                      {s.description && ` · ${s.description}`}
                    </span>
                  </span>
                  <Download className="mt-2 size-4 shrink-0 text-slate-400 group-hover:text-brand-600" aria-hidden />
                </button>
              </li>
            );
          })}
        </ul>
      </CardBody>
    </Card>
  );
}
