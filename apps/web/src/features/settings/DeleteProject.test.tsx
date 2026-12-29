import { afterEach, describe, expect, it, vi } from "vitest";
import type { Project } from "@/lib/types";
import { makeMe, renderAt } from "@/test/render";
import { DeleteProjectButton, DeleteProjectCard } from "./DeleteProject";

afterEach(() => vi.unstubAllGlobals());

const project = { id: "p1", code: "P-1", name: "Tower one" } as Project;
const at = (role: string) =>
  renderAt({
    ui: () => (
      <div id="page">
        <DeleteProjectCard project={project} />
        <DeleteProjectButton project={project} />
      </div>
    ),
    path: "/projects/$projectId/settings",
    url: "/projects/p1/settings",
    me: makeMe({ role }),
  });

describe("deleting a project from its settings", () => {
  it("is offered to an admin", async () => {
    expect(await at("admin")).toContain("Delete project");
  });

  it("is not shown to any other role", async () => {
    for (const role of ["project_manager", "site_engineer", "almost_admin"]) {
      const html = await at(role);
      expect(html).toContain('id="page"');
      expect(html).not.toContain("Delete");
    }
  });
});
