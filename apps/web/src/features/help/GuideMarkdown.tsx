import type { HelpGuideSummary } from "@pmis/shared";
import { Link } from "@tanstack/react-router";
import { ExternalLink } from "lucide-react";
import { Children, type ComponentProps, isValidElement, type ReactNode, useMemo } from "react";
import Markdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import { cn } from "@/lib/cn";
import { headingId, resolveGuideLink } from "./help-model";

/** The plain text of rendered children, for heading anchors. */
function textOf(node: ReactNode): string {
  return Children.toArray(node)
    .map((c) => (typeof c === "string" || typeof c === "number" ? String(c) : isValidElement<{ children?: ReactNode }>(c) ? textOf(c.props.children) : ""))
    .join("");
}

/**
 * A guide's Markdown in the app's look. Links to other guides open them under /help; links to files of the repository
 * outside docs/guides (ADRs, the shortcuts) are not served, so they read as text with the path on hover.
 */
export function GuideMarkdown({ markdown, guide, knownSlugs }: { markdown: string; guide: Pick<HelpGuideSummary, "stepId">; knownSlugs?: ReadonlySet<string> }) {
  const components = useMemo<Components>(
    () => ({
      h1: ({ children }) => <h2 className="mb-3 mt-8 text-xl font-semibold text-ink first:mt-0">{children}</h2>,
      h2: ({ children }) => (
        <h2 id={headingId(textOf(children))} className="mb-3 mt-9 scroll-mt-28 border-b border-line pb-2 text-lg font-semibold text-ink first:mt-0">
          {children}
        </h2>
      ),
      h3: ({ children }) => (
        <h3 id={headingId(textOf(children))} className="mb-2 mt-6 scroll-mt-28 text-[0.9375rem] font-semibold text-ink">
          {children}
        </h3>
      ),
      h4: ({ children }) => <h4 className="mb-2 mt-5 text-sm font-semibold text-ink">{children}</h4>,
      p: ({ children }) => <p className="my-3 leading-relaxed">{children}</p>,
      ul: ({ children }) => <ul className="my-3 list-disc space-y-1.5 pl-6 leading-relaxed marker:text-slate-400">{children}</ul>,
      ol: ({ children }) => <ol className="my-3 list-decimal space-y-1.5 pl-6 leading-relaxed marker:font-medium marker:text-brand-600">{children}</ol>,
      li: ({ children }) => <li className="pl-1 [&>p]:my-1">{children}</li>,
      blockquote: ({ children }) => <blockquote className="my-4 rounded-r-lg border-l-4 border-brand-200 bg-brand-50/60 px-4 py-1 text-ink">{children}</blockquote>,
      hr: () => <hr className="my-8 border-line" />,
      strong: ({ children }) => <strong className="font-semibold text-ink">{children}</strong>,
      code: ({ className, children }: ComponentProps<"code">) =>
        className?.startsWith("language-") ? (
          <code className={className}>{children}</code>
        ) : (
          <code className="rounded-md border border-line bg-slate-50 px-1.5 py-0.5 font-mono text-[0.8125rem] text-ink">{children}</code>
        ),
      pre: ({ children }) => (
        <pre className="my-4 overflow-x-auto rounded-xl border border-line bg-slate-50 px-4 py-3 font-mono text-[0.8125rem] leading-relaxed text-ink [&>code]:border-0 [&>code]:bg-transparent [&>code]:p-0">
          {children}
        </pre>
      ),
      table: ({ children }) => (
        <div className="my-4 overflow-x-auto rounded-xl border border-line">
          <table className="w-full border-collapse text-left text-sm">{children}</table>
        </div>
      ),
      thead: ({ children }) => <thead className="bg-slate-50 text-[0.8125rem] font-semibold text-muted">{children}</thead>,
      tr: ({ children }) => <tr className="border-b border-line last:border-0">{children}</tr>,
      th: ({ children }) => <th className="px-4 py-2.5 font-semibold">{children}</th>,
      td: ({ children }) => <td className="px-4 py-2.5 align-top">{children}</td>,
      img: ({ alt }) => <span className="text-muted">{alt}</span>,
      a: ({ href, children }) => <GuideAnchor href={href ?? ""} guide={guide} knownSlugs={knownSlugs}>{children}</GuideAnchor>,
    }),
    [guide, knownSlugs],
  );
  return (
    <div className="text-[0.9375rem] text-ink" data-testid="guide-markdown">
      <Markdown remarkPlugins={[remarkGfm]} components={components} urlTransform={rawUrl}>
        {markdown}
      </Markdown>
    </div>
  );
}

/**
 * Hands every URL to the components as written: the only URLs are link targets, which resolveGuideLink allow-lists
 * (http, https, mailto, guides), and image sources, which are never used (an image shows its alt text). The default
 * transform would blank an unsafe href, which would then read as a link to the guide's own folder.
 */
const rawUrl = (url: string) => url;

const linkClass = "font-medium text-brand-600 underline decoration-brand-200 underline-offset-2 hover:decoration-brand-600";

function GuideAnchor({ href, guide, knownSlugs, children }: { href: string; guide: Pick<HelpGuideSummary, "stepId">; knownSlugs?: ReadonlySet<string>; children: ReactNode }) {
  const link = resolveGuideLink(href, guide, knownSlugs);
  switch (link.kind) {
    case "guide":
      return (
        <Link to="/help/$slug" params={{ slug: link.slug }} hash={link.hash ?? undefined} className={linkClass}>
          {children}
        </Link>
      );
    case "anchor":
      return (
        <a href={`#${link.hash}`} className={linkClass}>
          {children}
        </a>
      );
    case "external":
      return (
        <a href={link.href} target="_blank" rel="noreferrer" className={cn(linkClass, "inline-flex items-baseline gap-0.5")}>
          {children}
          <ExternalLink className="size-3 self-center" aria-hidden />
        </a>
      );
    case "text":
      return <span>{children}</span>;
    case "repo":
      return (
        <span className="cursor-help underline decoration-slate-300 decoration-dotted underline-offset-2" title={`In the repository: ${link.path}`} data-repo-path={link.path}>
          {children}
        </span>
      );
  }
}
