/**
 * The tester guides in docs/guides (ADR 0029), read and checked once at startup. A guide that breaks the rules stops
 * the API from starting with a message naming the file and the problem, so a broken guide fails in tests and CI, not
 * in front of a tester.
 */
import fs from "node:fs";
import path from "node:path";
import { HELP_STEP_SECTIONS, type HelpGuide, type HelpGuideSummary, type HelpRouteMap, type HelpStepId, helpStepFrontMatterSchema, type HelpTrack } from "@pmis/shared";
import { parse as parseYaml } from "yaml";
import { findRepoRoot } from "../env";

/** The single-file guides beside the walkthrough, in the order they follow the steps. README comes first of all. */
const SINGLE_GUIDES: { slug: string; track: HelpTrack }[] = [
  { slug: "director", track: "role" },
  { slug: "project-manager", track: "role" },
  { slug: "site-engineer", track: "role" },
  { slug: "known-gaps", track: "reference" },
];
const README: { slug: string; track: HelpTrack } = { slug: "README", track: "reference" };
const STEP_FOLDER = "walkthrough";
/** `<id>-<slug>.md`, for example 05-boq-import.md or 06b-categories-and-stages.md. */
const STEP_FILE = /^([0-9]{2}[a-z]?)-[a-z0-9]+(?:-[a-z0-9]+)*\.md$/;

/** A part of a guide under one level-two heading, as plain text; the part above the first heading has none. */
export interface GuideSection {
  heading: string | null;
  text: string;
}

export interface LoadedGuide extends HelpGuide {
  sections: GuideSection[];
}

export interface GuideLibrary {
  /** The folder the guides were read from, with the sample files in its files/ folder; null when there are no guides. */
  dir: string | null;
  /** Every guide in reading order: README, the steps in id order, the role guides, known gaps. */
  guides: LoadedGuide[];
  /** Current step ids in order: the rows of the test checklist. */
  stepIds: HelpStepId[];
  routes: HelpRouteMap;
}

/** No guides at all: every guide and step answers 404 and every list is empty. */
export const EMPTY_GUIDE_LIBRARY: GuideLibrary = Object.freeze({ dir: null, guides: [], stepIds: [], routes: {} });

/**
 * Where the guides are: GUIDES_DIR when it is set, whether or not it exists (a configured folder that is missing is a
 * mistake, and loadGuides says so); otherwise docs/guides in the repo the API runs from, when there is one. Null when
 * neither is there, as in a deployment that ships only the built API.
 */
export function guidesDir(env: NodeJS.ProcessEnv = process.env, root: string | null = findRepoRoot()): string | null {
  const configured = env.GUIDES_DIR?.trim();
  if (configured) return path.resolve(configured);
  if (!root) return null;
  const dir = path.join(root, "docs", "guides");
  return fs.existsSync(dir) ? dir : null;
}

/**
 * The guide library the API serves (ADR 0029). Guides that are there are checked strictly, and an invalid one stops
 * the start. When no guides folder is found at all, `warn` is told and the library is empty: the help endpoints list
 * nothing and answer 404 to any one guide, step or sample, and the rest of the API starts as usual.
 */
export function loadGuideLibrary(warn: (message: string) => void, env: NodeJS.ProcessEnv = process.env, root: string | null = findRepoRoot()): GuideLibrary {
  const dir = guidesDir(env, root);
  if (dir) return loadGuides(dir);
  warn("No tester guides: GUIDES_DIR is not set and there is no docs/guides in a repository around the API, so the help module serves no guides or samples (ADR 0029)");
  return EMPTY_GUIDE_LIBRARY;
}

/** Strips Markdown down to the words a reader sees, for search and excerpts. */
export function plainText(markdown: string): string {
  return markdown
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/^\s{0,3}#{1,6}\s+/gm, "")
    .replace(/^\s*(?:[-*+]|\d+\.)\s+/gm, "")
    .replace(/^\s*\|?[-:| ]+\|[-:| ]*$/gm, " ")
    .replace(/[`*_|>]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** Level-two headings outside code blocks, with the line each starts on. */
function headings(body: string): { heading: string; line: number }[] {
  const out: { heading: string; line: number }[] = [];
  let fenced = false;
  body.split("\n").forEach((line, i) => {
    if (/^\s*(```|~~~)/.test(line)) fenced = !fenced;
    const m = !fenced && /^## +(.+?)\s*#*\s*$/.exec(line);
    if (m) out.push({ heading: m[1]!, line: i });
  });
  return out;
}

function sectionsOf(body: string): GuideSection[] {
  const lines = body.split("\n");
  const hs = headings(body);
  const sections: GuideSection[] = [];
  const pre = plainText(lines.slice(0, hs[0]?.line ?? lines.length).join("\n"));
  if (pre) sections.push({ heading: null, text: pre });
  hs.forEach((h, i) => sections.push({ heading: h.heading, text: plainText(lines.slice(h.line + 1, hs[i + 1]?.line ?? lines.length).join("\n")) }));
  return sections;
}

/** Splits `---` front matter from the body; null front matter when the file has none. */
function splitFrontMatter(text: string): { frontMatter: string | null; body: string } {
  text = text.replaceAll("\r\n", "\n");
  const m = /^---\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/.exec(text);
  if (!m) return { frontMatter: null, body: text };
  return { frontMatter: m[1]!, body: text.slice(m[0].length).replace(/^\s*\n/, "") };
}

function firstTitle(body: string): string | null {
  return /^# +(.+?)\s*#*\s*$/m.exec(body)?.[1] ?? null;
}

const listMarkdown = (dir: string) =>
  fs
    .readdirSync(dir, { withFileTypes: true })
    .filter((e) => e.isFile() && e.name.endsWith(".md") && !e.name.startsWith("_"))
    .map((e) => e.name)
    .sort();

/**
 * Reads and checks every guide under `dir`. Throws one error listing every problem, each with its file, so a writer
 * fixes them in one go.
 */
export function loadGuides(dir: string): GuideLibrary {
  if (!fs.existsSync(path.join(dir, STEP_FOLDER))) throw new Error(`Tester guides not found: ${path.join(dir, STEP_FOLDER)} does not exist (GUIDES_DIR, ADR 0029)`);
  const problems: string[] = [];
  const problem = (file: string, message: string) => problems.push(`${file}: ${message}`);

  const steps: LoadedGuide[] = [];
  for (const name of listMarkdown(path.join(dir, STEP_FOLDER))) {
    const file = path.join(STEP_FOLDER, name);
    const fileId = STEP_FILE.exec(name)?.[1];
    if (!fileId) {
      problem(file, "the file name must be <id>-<slug>.md, for example 05-boq-import.md, with a lowercase slug");
      continue;
    }
    const { frontMatter, body } = splitFrontMatter(fs.readFileSync(path.join(dir, file), "utf8"));
    if (frontMatter === null) {
      problem(file, "no front matter: start the file with --- id, title, track and routes --- as in _template.md");
      continue;
    }
    let raw: unknown;
    try {
      raw = parseYaml(frontMatter);
    } catch (e) {
      problem(file, `the front matter is not valid YAML: ${(e as Error).message.split("\n")[0]}`);
      continue;
    }
    const fm = helpStepFrontMatterSchema.safeParse(raw);
    if (!fm.success) {
      for (const issue of fm.error.issues) problem(file, `front matter ${issue.path.join(".") || "(whole)"}: ${issue.message}${issue.path[0] === "id" ? ' (quote the id, for example id: "05")' : ""}`);
      continue;
    }
    if (fm.data.id !== fileId) problem(file, `the id "${fm.data.id}" does not match the file name, which starts with "${fileId}"`);
    const found = headings(body).map((h) => h.heading);
    if (found.join("\n") !== HELP_STEP_SECTIONS.join("\n")) {
      problem(file, `the level-two headings must be ${HELP_STEP_SECTIONS.map((s) => `"${s}"`).join(", ")} in this order; found ${found.length ? found.map((s) => `"${s}"`).join(", ") : "none"}`);
    }
    steps.push({ slug: name.slice(0, -3), title: fm.data.title, track: fm.data.track, stepId: fm.data.id, markdown: body, routes: fm.data.routes, sections: sectionsOf(body) });
  }

  const byId = new Map<string, string>();
  for (const s of steps) {
    const other = byId.get(s.stepId!);
    if (other) problem(path.join(STEP_FOLDER, `${s.slug}.md`), `the id "${s.stepId}" is also used by ${other}.md`);
    else byId.set(s.stepId!, s.slug);
  }
  steps.sort((a, b) => (a.stepId! < b.stepId! ? -1 : a.stepId! > b.stepId! ? 1 : 0));

  const single = (spec: { slug: string; track: HelpTrack }): LoadedGuide | null => {
    const file = `${spec.slug}.md`;
    if (!fs.existsSync(path.join(dir, file))) {
      problem(file, "missing: every role guide, README and known gaps must exist (ADR 0029)");
      return null;
    }
    const { frontMatter, body } = splitFrontMatter(fs.readFileSync(path.join(dir, file), "utf8"));
    if (frontMatter !== null) problem(file, "only walkthrough step files have front matter");
    const title = firstTitle(body);
    if (!title) problem(file, 'no title: start the file with a level-one heading ("# Title")');
    return { slug: spec.slug, title: title ?? spec.slug, track: spec.track, stepId: null, markdown: body, routes: [], sections: sectionsOf(body) };
  };
  const readme = single(README);
  const others = SINGLE_GUIDES.map(single);
  const known = new Set([README, ...SINGLE_GUIDES].map((g) => `${g.slug}.md`));
  for (const name of listMarkdown(dir)) {
    if (!known.has(name)) problem(name, `not a known guide: walkthrough steps go in ${STEP_FOLDER}/, and a new single-file guide needs adding to the help module (apps/api/src/help/guides.ts)`);
  }

  if (problems.length) throw new Error(`Invalid tester guides in ${dir} (ADR 0029):\n${problems.map((p) => `- ${p.replaceAll("\\", "/")}`).join("\n")}`);

  const routes: HelpRouteMap = {};
  for (const s of steps) for (const r of s.routes) if (!(routes[r] ??= []).includes(s.stepId!)) routes[r]!.push(s.stepId!);
  return { dir, guides: [readme!, ...steps, ...(others as LoadedGuide[])], stepIds: steps.map((s) => s.stepId!), routes };
}

export const summary = (g: LoadedGuide): HelpGuideSummary => ({ slug: g.slug, title: g.title, track: g.track, stepId: g.stepId });
export const fullGuide = (g: LoadedGuide): HelpGuide => ({ ...summary(g), markdown: g.markdown, routes: g.routes });
