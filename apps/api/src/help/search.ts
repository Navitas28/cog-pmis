import type { HelpSearchHit } from "@pmis/shared";
import type { GuideLibrary } from "./guides";

export const SEARCH_LIMIT = 20;
const EXCERPT_BEFORE = 70;
const EXCERPT_LENGTH = 200;

const terms = (q: string) => [...new Set(q.toLowerCase().split(/[^\p{L}\p{N}$]+/u).filter(Boolean))];

const countOf = (haystack: string, needle: string) => {
  let n = 0;
  for (let i = haystack.indexOf(needle); i !== -1 && n < 5; i = haystack.indexOf(needle, i + needle.length)) n++;
  return n;
};

/** About 200 characters of `text` around `at`, cut at word boundaries, with "..." where it was cut. */
function excerptAt(text: string, at: number): string {
  if (text.length <= EXCERPT_LENGTH) return text;
  let start = Math.max(0, at - EXCERPT_BEFORE);
  let end = Math.min(text.length, start + EXCERPT_LENGTH);
  start = Math.max(0, end - EXCERPT_LENGTH);
  if (start > 0) start = text.indexOf(" ", start) + 1 || start;
  if (end < text.length) end = text.lastIndexOf(" ", end) > start ? text.lastIndexOf(" ", end) : end;
  return `${start > 0 ? "..." : ""}${text.slice(start, end).trim()}${end < text.length ? "..." : ""}`;
}

/**
 * Searches every section of every guide. A section matches when each word of the query is in it, its heading or its
 * guide's title; the whole phrase and matches in titles and headings rank higher. Best first, at most 20.
 */
export function searchGuides(library: GuideLibrary, query: string): HelpSearchHit[] {
  const phrase = query.trim().toLowerCase().replace(/\s+/g, " ");
  const words = terms(phrase);
  if (!words.length) return [];
  const hits: (HelpSearchHit & { score: number; order: number })[] = [];
  let order = 0;
  for (const guide of library.guides) {
    const title = guide.title.toLowerCase();
    for (const section of guide.sections) {
      order++;
      const heading = (section.heading ?? "").toLowerCase();
      const text = section.text.toLowerCase();
      if (!words.every((w) => title.includes(w) || heading.includes(w) || text.includes(w))) continue;
      let score = 0;
      if (title.includes(phrase)) score += 50;
      if (heading.includes(phrase)) score += 30;
      if (text.includes(phrase)) score += 20;
      for (const w of words) score += (title.includes(w) ? 10 : 0) + (heading.includes(w) ? 6 : 0) + countOf(text, w);
      const at = text.indexOf(phrase) !== -1 ? text.indexOf(phrase) : Math.max(0, Math.min(...words.map((w) => text.indexOf(w)).filter((i) => i >= 0), text.length));
      hits.push({ slug: guide.slug, title: guide.title, stepId: guide.stepId, section: section.heading, excerpt: excerptAt(section.text, at >= text.length ? 0 : at), score, order });
    }
  }
  hits.sort((a, b) => b.score - a.score || a.order - b.order);
  return hits.slice(0, SEARCH_LIMIT).map(({ score: _s, order: _o, ...hit }) => hit);
}
