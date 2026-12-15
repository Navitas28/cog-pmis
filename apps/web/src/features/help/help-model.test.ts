import type { HelpGuideSummary } from "@pmis/shared";
import { describe, expect, it } from "vitest";
import { checklistNoteError, countStatuses, groupGuidesByTrack, headingId, needsNote, normaliseRoutePath, resolveGuideLink, stepNeighbours, stepsForRoute } from "./help-model";

const step = (stepId: string, slug: string, track: HelpGuideSummary["track"] = "walkthrough"): HelpGuideSummary => ({ slug, title: `Title ${stepId}`, track, stepId });
const doc = (slug: string, track: HelpGuideSummary["track"]): HelpGuideSummary => ({ slug, title: slug, track, stepId: null });

const guides: HelpGuideSummary[] = [
  doc("README", "reference"),
  step("06b", "06b-categories-and-stages"),
  step("05", "05-boq-import"),
  step("06", "06-assign-quantities"),
  step("17", "17-fresh-company", "project-import"),
  doc("director", "role"),
  doc("known-gaps", "reference"),
];

describe("resolveGuideLink", () => {
  const fromStep = { stepId: "05" };
  const fromRoot = { stepId: null };

  it("opens a step file next to a step as its guide", () => {
    expect(resolveGuideLink("06-assign-quantities.md", fromStep)).toEqual({ kind: "guide", slug: "06-assign-quantities", hash: null });
  });

  it("opens a guide one folder up, keeping the section", () => {
    expect(resolveGuideLink("../known-gaps.md#boq", fromStep)).toEqual({ kind: "guide", slug: "known-gaps", hash: "boq" });
  });

  it("opens a step from a guide at the top of docs/guides", () => {
    expect(resolveGuideLink("walkthrough/00-tester-setup.md", fromRoot)).toEqual({ kind: "guide", slug: "00-tester-setup", hash: null });
  });

  it("leaves repository files outside docs/guides as text, with their path", () => {
    expect(resolveGuideLink("../../shortcuts.md", fromStep)).toEqual({ kind: "repo", path: "docs/shortcuts.md" });
    expect(resolveGuideLink("../../adr/0021-metadata-framework.md", fromStep)).toEqual({ kind: "repo", path: "docs/adr/0021-metadata-framework.md" });
    expect(resolveGuideLink("../adr/0028-test-companies.md", fromRoot)).toEqual({ kind: "repo", path: "docs/adr/0028-test-companies.md" });
    expect(resolveGuideLink("../../domain-model.md#3-glossary", fromStep)).toEqual({ kind: "repo", path: "docs/domain-model.md" });
    expect(resolveGuideLink("../../../CLAUDE.md", fromStep)).toEqual({ kind: "repo", path: "CLAUDE.md" });
  });

  it("does not link the template or a guide that does not exist", () => {
    expect(resolveGuideLink("../_template.md", fromStep).kind).toBe("repo");
    expect(resolveGuideLink("99-gone.md", fromStep, new Set(["05-boq-import"])).kind).toBe("repo");
    expect(resolveGuideLink("05-boq-import.md", fromStep, new Set(["05-boq-import"])).kind).toBe("guide");
  });

  it("keeps anchors on the page and web links as they are", () => {
    expect(resolveGuideLink("#checks", fromStep)).toEqual({ kind: "anchor", hash: "checks" });
    expect(resolveGuideLink("https://example.com/x", fromStep)).toEqual({ kind: "external", href: "https://example.com/x" });
    expect(resolveGuideLink("http://localhost:8035", fromStep)).toEqual({ kind: "external", href: "http://localhost:8035" });
    expect(resolveGuideLink("HTTPS://Example.com", fromStep)).toEqual({ kind: "external", href: "HTTPS://Example.com" });
    expect(resolveGuideLink("mailto:qa@example.com", fromStep)).toEqual({ kind: "external", href: "mailto:qa@example.com" });
  });

  it("reads a malformed escape in a link as written", () => {
    expect(resolveGuideLink("../../100%-done.md", fromStep)).toEqual({ kind: "repo", path: "docs/100%-done.md" });
  });

  it("never links any other scheme, however it is written", () => {
    const hrefs = [
      "javascript:alert(1)",
      "JavaScript:alert(1)",
      " javascript:alert(1)",
      "java\tscript:alert(1)",
      "java\nscript:alert(1)",
      "\u0001javascript:alert(1)",
      "data:text/html,<script>alert(1)</script>",
      "vbscript:msgbox(1)",
      "file:///etc/passwd",
      "ftp://example.com",
      "tel:+919811100001",
      "//evil.example/x",
      "\\\\evil.example/x",
    ];
    for (const href of hrefs) expect(resolveGuideLink(href, fromStep), href).toEqual({ kind: "text" });
  });
});

describe("headingId", () => {
  it("makes GitHub's anchors", () => {
    expect(headingId("What you should see")).toBe("what-you-should-see");
    expect(headingId("20.5 Project import and data gaps")).toBe("205-project-import-and-data-gaps");
    expect(headingId("Walkthrough (steps 00 to 16)")).toBe("walkthrough-steps-00-to-16");
  });
});

describe("the page's steps", () => {
  it("writes index routes and layouts without the trailing slash", () => {
    expect(normaliseRoutePath("/projects/$projectId/")).toBe("/projects/$projectId");
    expect(normaliseRoutePath("/projects/$projectId/boq")).toBe("/projects/$projectId/boq");
    expect(normaliseRoutePath("/")).toBe("/");
  });

  it("lists the steps that name the route, in id order, and none elsewhere", () => {
    const map = { "/projects/$projectId/boq": ["06", "05", "06b"], "/projects/$projectId": ["17"] };
    expect(stepsForRoute(map, guides, "/projects/$projectId/boq").map((g) => g.stepId)).toEqual(["05", "06", "06b"]);
    expect(stepsForRoute(map, guides, "/projects/$projectId/").map((g) => g.stepId)).toEqual(["17"]);
    expect(stepsForRoute(map, guides, "/tasks")).toEqual([]);
    expect(stepsForRoute(undefined, guides, "/projects/$projectId/boq")).toEqual([]);
  });

  it("drops a step the guide list does not know", () => {
    expect(stepsForRoute({ "/tasks": ["05", "42"] }, guides, "/tasks").map((g) => g.stepId)).toEqual(["05"]);
  });
});

describe("guide lists", () => {
  it("groups by track in track order, steps in id order", () => {
    const groups = groupGuidesByTrack(guides);
    expect(groups.map((g) => g.track)).toEqual(["walkthrough", "project-import", "role", "reference"]);
    expect(groups[0]!.guides.map((g) => g.stepId)).toEqual(["05", "06", "06b"]);
    expect(groups[3]!.guides.map((g) => g.slug)).toEqual(["README", "known-gaps"]);
  });

  it("finds the steps before and after, across tracks", () => {
    expect(stepNeighbours(guides, "06b-categories-and-stages")).toEqual({ prev: guides[3], next: guides[4] });
    expect(stepNeighbours(guides, "05-boq-import").prev).toBeNull();
    expect(stepNeighbours(guides, "director")).toEqual({ prev: null, next: null });
  });
});

describe("checklist notes", () => {
  it("needs a note for failed and blocked only", () => {
    expect(needsNote("failed")).toBe(true);
    expect(needsNote("blocked")).toBe(true);
    expect(needsNote("passed")).toBe(false);
    expect(needsNote("not_started")).toBe(false);
  });

  it("refuses a failed or blocked step without a note, blank counts as none", () => {
    expect(checklistNoteError("failed", "")).toBe("Say what failed or what blocked the step");
    expect(checklistNoteError("blocked", "   ")).toBe("Say what failed or what blocked the step");
    expect(checklistNoteError("failed", "Action 8: the total was 3.85 Cr")).toBeNull();
    expect(checklistNoteError("passed", "")).toBeNull();
  });

  it("counts steps by status", () => {
    expect(countStatuses([{ status: "passed" }, { status: "passed" }, { status: "blocked" }])).toEqual({ not_started: 0, passed: 2, failed: 0, blocked: 1 });
  });
});
