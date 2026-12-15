import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { HELP_STEP_SECTIONS } from "@pmis/shared";
import { afterEach, describe, expect, it } from "vitest";
import { findRepoRoot } from "../env";
import { EMPTY_GUIDE_LIBRARY, guidesDir, loadGuideLibrary, loadGuides } from "./guides";
import { HELP_SAMPLES, loadSamples, SAMPLE_FOLDER } from "./samples";
import { searchGuides } from "./search";

const realDir = path.join(findRepoRoot()!, "docs", "guides");

/** The real guides: a guide that breaks the rules fails this test, and so CI. */
describe("the tester guides in docs/guides", () => {
  const library = loadGuides(realDir);

  it("load and pass every check", () => {
    expect(library.guides[0]).toMatchObject({ slug: "README", track: "reference", stepId: null, title: "Guides for testers" });
    expect(library.guides.slice(-4).map((g) => [g.slug, g.track])).toEqual([
      ["director", "role"],
      ["project-manager", "role"],
      ["site-engineer", "role"],
      ["known-gaps", "reference"],
    ]);
    expect(library.guides.some((g) => g.slug.startsWith("_"))).toBe(false);
  });

  it("list the steps in id order, with 06b after 06", () => {
    expect(library.stepIds).toEqual([...library.stepIds].sort());
    expect(library.stepIds.slice(0, 7)).toEqual(["00", "01", "03", "04", "05", "06", "06b"]);
    expect(library.guides.find((g) => g.stepId === "05")).toMatchObject({ slug: "05-boq-import", title: "BOQ Excel import wizard", track: "walkthrough" });
  });

  it("map each route to the steps whose ? opens it", () => {
    expect(library.routes["/projects/$projectId/boq"]).toEqual(expect.arrayContaining(["05", "06"]));
    const ids = library.routes["/projects/$projectId/boq"]!;
    expect(ids).toEqual([...ids].sort());
  });

  it("serve the step bodies without front matter", () => {
    const step = library.guides.find((g) => g.stepId === "05")!;
    expect(step.markdown.startsWith("## Goal")).toBe(true);
    expect(step.sections.map((s) => s.heading)).toEqual([...HELP_STEP_SECTIONS]);
  });

  it("are found by search, with the section and an excerpt", () => {
    const [hit] = searchGuides(library, "Headers on row 4");
    expect(hit).toMatchObject({ slug: "05-boq-import", stepId: "05", section: "Actions" });
    expect(hit!.excerpt).toContain("Headers on row 4");
    expect(hit!.excerpt.length).toBeLessThanOrEqual(210);
    expect(searchGuides(library, "zzqx nothing like this")).toEqual([]);
    expect(searchGuides(library, "import").length).toBeLessThanOrEqual(20);
  });

  it("name the sample files they use", () => {
    const samples = loadSamples(library);
    expect(samples.map((s) => s.name)).toEqual(HELP_SAMPLES.map((s) => s.name));
    expect(samples.find((s) => s.name === "sample-building-boq.xlsx")!.info.usedBy).toContain("05-boq-import");
    expect(samples.find((s) => s.name === "tower-block-schedule.xml")!.info.usedBy).toEqual(expect.arrayContaining(["23-schedule-converter-down", "24-clear-the-gaps-then-revert"]));
  });

  it("come from GUIDES_DIR when it is set", () => {
    expect(guidesDir({})).toBe(realDir);
    expect(guidesDir({ GUIDES_DIR: "/srv/guides" })).toBe(path.resolve("/srv/guides"));
  });

  it("bring their sample files along to a GUIDES_DIR outside any repo, as in a deployment", () => {
    const deployed = fs.mkdtempSync(path.join(os.tmpdir(), "pmis-deployed-guides-"));
    try {
      fs.cpSync(realDir, deployed, { recursive: true });
      const copy = loadGuideLibrary(() => {}, { GUIDES_DIR: deployed }, null);
      expect(copy.dir).toBe(deployed);
      const samples = loadSamples(copy);
      expect(samples.map((s) => s.name)).toEqual(HELP_SAMPLES.map((s) => s.name));
      expect(samples.every((s) => s.path.startsWith(path.join(deployed, SAMPLE_FOLDER)))).toBe(true);
    } finally {
      fs.rmSync(deployed, { recursive: true, force: true });
    }
  });
});

describe("no guides folder", () => {
  const warnings: string[] = [];
  const warn = (m: string) => warnings.push(m);
  let dir: string;

  afterEach(() => {
    warnings.length = 0;
    if (dir) fs.rmSync(dir, { recursive: true, force: true });
  });

  it("outside a repo: a warning and an empty library, with no samples", () => {
    expect(guidesDir({}, null)).toBeNull();
    const library = loadGuideLibrary(warn, {}, null);
    expect(library).toEqual(EMPTY_GUIDE_LIBRARY);
    expect(library).toEqual({ dir: null, guides: [], stepIds: [], routes: {} });
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain("GUIDES_DIR is not set");
    expect(searchGuides(library, "boq")).toEqual([]);
    expect(loadSamples(library)).toEqual([]);
  });

  it("in a repo without docs/guides: the same", () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "pmis-noguides-"));
    expect(guidesDir({}, dir)).toBeNull();
    expect(loadGuideLibrary(warn, {}, dir)).toEqual(EMPTY_GUIDE_LIBRARY);
    expect(warnings).toHaveLength(1);
  });

  it("a GUIDES_DIR that is missing still stops the start", () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "pmis-noguides-"));
    const missing = path.join(dir, "guides");
    expect(() => loadGuideLibrary(warn, { GUIDES_DIR: missing }, null)).toThrow(`Tester guides not found: ${path.join(missing, "walkthrough")}`);
    expect(warnings).toEqual([]);
  });

  it("guides that are there are checked strictly", () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "pmis-noguides-"));
    fs.mkdirSync(path.join(dir, "docs", "guides", "walkthrough"), { recursive: true });
    expect(() => loadGuideLibrary(warn, {}, dir)).toThrow("Invalid tester guides");
    expect(loadGuideLibrary(warn, {}, findRepoRoot()).stepIds).toContain("05");
    expect(warnings).toEqual([]);
  });
});

describe("a broken guide", () => {
  let dir: string;
  const step = (id: string, extra: { headings?: string[]; frontMatter?: string } = {}) =>
    `---\n${extra.frontMatter ?? `id: "${id}"\ntitle: Step ${id}\ntrack: walkthrough\nroutes:\n  - /projects`}\n---\n\n${(extra.headings ?? [...HELP_STEP_SECTIONS]).map((h) => `## ${h}\n\nText.\n`).join("\n")}`;
  /** A guides folder that loads, with `files` written over it. */
  const guides = (files: Record<string, string>) => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "pmis-guides-"));
    fs.mkdirSync(path.join(dir, "walkthrough"));
    const all: Record<string, string> = {
      "README.md": "# Guides\n",
      "director.md": "# Director\n",
      "project-manager.md": "# Project manager\n",
      "site-engineer.md": "# Site engineer\n",
      "known-gaps.md": "# Known gaps\n",
      "_template.md": "anything",
      "walkthrough/00-setup.md": step("00"),
      ...files,
    };
    for (const [name, text] of Object.entries(all)) fs.writeFileSync(path.join(dir, name), text);
    return dir;
  };
  const failure = (files: Record<string, string>) => {
    try {
      loadGuides(guides(files));
    } catch (e) {
      return (e as Error).message;
    }
    throw new Error("The guides loaded");
  };

  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

  it("loads when it is right, ignoring files that start with _", () => {
    expect(loadGuides(guides({ "walkthrough/_draft.md": "not a step" })).stepIds).toEqual(["00"]);
  });

  it("stops the start with the file and the problem", () => {
    expect(failure({ "walkthrough/05-boq.md": step("05", { headings: ["Goal", "Role", "Checks"] }) })).toContain(
      'walkthrough/05-boq.md: the level-two headings must be "Goal", "Role", "Actions", "What you should see", "Checks", "Why", "Known gaps" in this order; found "Goal", "Role", "Checks"',
    );
    expect(failure({ "walkthrough/05-boq.md": step("06") })).toContain('walkthrough/05-boq.md: the id "06" does not match the file name, which starts with "05"');
    expect(failure({ "walkthrough/00-again.md": step("00") })).toContain('walkthrough/00-setup.md: the id "00" is also used by 00-again.md');
    expect(failure({ "walkthrough/05-boq.md": step("05", { frontMatter: "id: 05\ntitle: T\ntrack: walkthrough" }) })).toContain("walkthrough/05-boq.md: front matter id:");
    expect(failure({ "walkthrough/05-boq.md": step("05", { frontMatter: 'id: "05"\ntitle: T\ntrack: roads' }) })).toContain("walkthrough/05-boq.md: front matter track:");
    expect(failure({ "walkthrough/05-boq.md": step("05", { frontMatter: 'id: "05"\ntitle: T\ntrack: walkthrough\nroutes:\n  - /projects/' }) })).toContain("No trailing slash");
    expect(failure({ "walkthrough/05-boq.md": "## Goal\n" })).toContain("walkthrough/05-boq.md: no front matter");
    expect(failure({ "walkthrough/5-boq.md": step("05") })).toContain("walkthrough/5-boq.md: the file name must be <id>-<slug>.md");
    expect(failure({ "walkthrough/05-boq.md": "---\nid: [\n---\n" })).toContain("walkthrough/05-boq.md: the front matter is not valid YAML");
    expect(failure({ "director.md": "No title here\n" })).toContain("director.md: no title");
    expect(failure({ "extra.md": "# Extra\n" })).toContain("extra.md: not a known guide");
  });

  it("names every problem at once", () => {
    const message = failure({ "walkthrough/05-boq.md": step("06"), "director.md": "No title\n" });
    expect(message).toContain("05-boq.md");
    expect(message).toContain("director.md");
  });
});
