import type { HelpChecklist, HelpGuideSummary, HelpRouteMap } from "@pmis/shared";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AppShell } from "@/components/AppShell";
import { Page } from "@/components/Page";
import { makeMe, renderAt } from "@/test/render";
import { ChecklistControl } from "./ChecklistControl";
import { GuideButton, GuideStepsPanel } from "./GuideButton";
import { GuideMarkdown } from "./GuideMarkdown";
import { HelpPage } from "./HelpPage";
import { helpKeys } from "./hooks";

afterEach(() => vi.unstubAllGlobals());

const guides: HelpGuideSummary[] = [
  { slug: "README", title: "Guides for testers", track: "reference", stepId: null },
  { slug: "05-boq-import", title: "BOQ Excel import wizard", track: "walkthrough", stepId: "05" },
  { slug: "06-assign-quantities", title: "Assign quantities to locations", track: "walkthrough", stepId: "06" },
  { slug: "07-schedule-import", title: "Schedule import and baseline", track: "walkthrough", stepId: "07" },
];
const routes: HelpRouteMap = { "/projects/$projectId/boq": ["06", "05"], "/projects/$projectId": ["07"] };
const checklist: HelpChecklist = {
  entries: [
    { stepId: "05", status: "passed", note: null, updatedAt: "2026-12-14T10:00:00Z" },
    { stepId: "06", status: "not_started", note: null, updatedAt: "2026-12-14T10:00:00Z" },
    { stepId: "07", status: "not_started", note: null, updatedAt: "2026-12-14T10:00:00Z" },
  ],
};
/** What the help endpoints answer a tester. */
const helpData: [readonly unknown[], unknown][] = [
  [helpKeys.guides(), guides],
  [helpKeys.routes(), routes],
  [helpKeys.checklist(), checklist],
  [["projects"], []],
  [["notifications", "unread-count"], { count: 0 }],
];

const page = () => (
  <Page title="BOQ">
    <p>content</p>
  </Page>
);

describe("visibility (ADR 0028)", () => {
  it("shows Help in the sidebar to users of a test company", async () => {
    const html = await renderAt({ ui: () => <AppShell />, path: "/", url: "/", me: makeMe({ test: true }), data: helpData });
    expect(html).toContain('href="/help"');
    expect(html).toContain(">Help<");
  });

  it("hides Help from users of any other company", async () => {
    const html = await renderAt({ ui: () => <AppShell />, path: "/", url: "/", me: makeMe({ test: false }), data: helpData });
    expect(html).not.toContain('href="/help"');
    expect(html).not.toContain(">Help<");
  });

  it("says Help is not available on /help outside a test company", async () => {
    const html = await renderAt({ ui: () => <HelpPage />, path: "/help", url: "/help", me: makeMe({ test: false }), data: helpData });
    expect(html).toContain("Help is not available");
    expect(html).not.toContain("BOQ Excel import wizard");
  });

  it("lists the guides by track on /help in a test company", async () => {
    const html = await renderAt({ ui: () => <HelpPage />, path: "/help", url: "/help", me: makeMe({ test: true }), data: helpData });
    expect(html).toContain("Walkthrough");
    expect(html).toContain('href="/help/05-boq-import"');
    expect(html).toContain("Your test progress");
    expect(html).toContain("Team progress");
  });

  it("offers the team view to admins only", async () => {
    const html = await renderAt({ ui: () => <HelpPage />, path: "/help", url: "/help", me: makeMe({ test: true, role: "site_engineer" }), data: helpData });
    expect(html).not.toContain("Team progress");
  });
});

describe('the page header "?" (ADR 0029)', () => {
  it("shows on a page a step names", async () => {
    const html = await renderAt({ ui: page, path: "/projects/$projectId/boq", url: "/projects/p1/boq", me: makeMe({ test: true }), data: helpData });
    expect(html).toContain('data-testid="page-guide-button"');
  });

  it("matches an index route without its trailing slash", async () => {
    const html = await renderAt({ ui: () => <GuideButton />, path: "/projects/$projectId/", url: "/projects/p1", me: makeMe({ test: true }), data: helpData });
    expect(html).toContain('data-testid="page-guide-button"');
  });

  it("is hidden on a page no step names", async () => {
    const html = await renderAt({ ui: page, path: "/tasks", url: "/tasks", me: makeMe({ test: true }), data: helpData });
    expect(html).not.toContain("page-guide-button");
  });

  it("is hidden outside a test company", async () => {
    const html = await renderAt({ ui: page, path: "/projects/$projectId/boq", url: "/projects/p1/boq", me: makeMe({ test: false }), data: helpData });
    expect(html).not.toContain("page-guide-button");
  });

  it("lists the page's steps in id order with the tester's status, linking to each", async () => {
    const steps = guides.filter((g) => g.stepId === "05" || g.stepId === "06");
    const html = await renderAt({ ui: () => <GuideStepsPanel steps={steps} />, path: "/projects/$projectId/boq", url: "/projects/p1/boq", me: makeMe({ test: true }), data: helpData });
    expect(html).toContain("2 steps check this page");
    expect(html.indexOf('href="/help/05-boq-import"')).toBeLessThan(html.indexOf('href="/help/06-assign-quantities"'));
    expect(html).toContain("Passed");
    expect(html).toContain('href="/help"');
  });
});

describe("guide Markdown", () => {
  const markdown = [
    "See [step 06](06-assign-quantities.md), [known gaps](../known-gaps.md#boq) and [shortcuts](../../shortcuts.md).",
    "",
    "## What you should see",
    "",
    "| Step | Title |",
    "|---|---|",
    "| 05 | [BOQ](05-boq-import.md) |",
  ].join("\n");

  it("opens guides under /help and leaves repository files as text", async () => {
    const html = await renderAt({
      ui: () => <GuideMarkdown markdown={markdown} guide={{ stepId: "05" }} />,
      path: "/help/$slug",
      url: "/help/05-boq-import",
      me: makeMe({ test: true }),
    });
    expect(html).toContain('href="/help/06-assign-quantities"');
    expect(html).toContain('href="/help/known-gaps#boq"');
    expect(html).toContain('href="/help/05-boq-import"');
    expect(html).not.toMatch(/href="[^"]*shortcuts/);
    expect(html).toContain('data-repo-path="docs/shortcuts.md"');
    expect(html).toContain('id="what-you-should-see"');
    expect(html).toContain("<table");
  });

  it("links only http, https and mailto outside the app, and shows any other scheme as text", async () => {
    const links = "[web](https://example.com/x) [mail](mailto:qa@example.com) [xss](javascript:alert(1)) [data](data:text/html,hi) [vb](vbscript:msgbox) [proto](//evil.example/x)";
    const html = await renderAt({
      ui: () => <GuideMarkdown markdown={links} guide={{ stepId: "05" }} />,
      path: "/help/$slug",
      url: "/help/05-boq-import",
      me: makeMe({ test: true }),
    });
    expect(html).toContain('href="https://example.com/x"');
    expect(html).toContain('href="mailto:qa@example.com"');
    expect(html).not.toMatch(/href="[^"]*(?:javascript|data:|vbscript|evil)/i);
    expect(html).not.toMatch(/href=""/);
    for (const text of ["xss", "data", "vb", "proto"]) expect(html).toContain(`<span>${text}</span>`);
  });
});

describe("the checklist control", () => {
  const entry = (status: "failed" | "passed") => ({ stepId: "05", status, note: status === "failed" ? "Action 8: total off" : null, updatedAt: "2026-12-14T10:00:00Z" });

  it("asks for a note on a failed step", async () => {
    const html = await renderAt({ ui: () => <ChecklistControl stepId="05" entry={entry("failed")} />, path: "/help/$slug", url: "/help/05-boq-import", me: makeMe({ test: true }) });
    expect(html).toMatch(/Note.*Required/s);
    expect(html).toContain("Action 8: total off");
    expect(html).toMatch(/role="radio" aria-checked="true"[^>]*>.*?Failed/s);
  });

  it("leaves the note optional on a passed step", async () => {
    const html = await renderAt({ ui: () => <ChecklistControl stepId="05" entry={entry("passed")} />, path: "/help/$slug", url: "/help/05-boq-import", me: makeMe({ test: true }) });
    expect(html).toContain("Optional");
    expect(html).not.toContain("Required");
  });
});
