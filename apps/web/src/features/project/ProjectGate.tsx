import { Outlet, useNavigate } from "@tanstack/react-router";
import { ARCHIVED_PROJECT_STATUS } from "@pmis/shared";
import { Archive, SearchX } from "lucide-react";
import { Page } from "@/components/Page";
import { Button, Card, CardBody, EmptyState, PageLoading } from "@/components/ui";
import { DeleteProjectButton } from "@/features/settings/DeleteProject";
import { ApiError } from "@/lib/api";
import { inSentence, LabelScope, useLabels } from "@/lib/labels";
import type { Project } from "@/lib/types";
import { useProject } from "./useProject";

/**
 * Every project screen goes through here. An archived project (domain model 20.5) is out of the project list and the
 * portfolio, and nothing in it changes; a direct link to any of its screens says so instead of showing empty screens
 * with actions the API refuses. So does a link to a project that was deleted (ADR 0049) or never was.
 */
export function ProjectGate() {
  const project = useProject();
  if (project.isLoading) return <PageLoading />;
  if (project.error instanceof ApiError && [400, 404].includes(project.error.status)) return <NoProject />;
  if (project.data?.status === ARCHIVED_PROJECT_STATUS) {
    return (
      <LabelScope vertical={project.data.vertical} project={project.data.labelOverrides}>
        <ArchivedProject project={project.data} />
      </LabelScope>
    );
  }
  return <Outlet />;
}

function NoProject() {
  const L = useLabels();
  const navigate = useNavigate();
  const P = inSentence(L("project"));
  return (
    <Page title={`${L("project")} not found`}>
      <Card>
        <CardBody>
          <EmptyState
            icon={SearchX}
            title={`This ${P} does not exist`}
            body="It may have been deleted."
            action={
              <Button variant="primary" onClick={() => navigate({ to: "/" })}>
                Back to the portfolio
              </Button>
            }
          />
        </CardBody>
      </Card>
    </Page>
  );
}

function ArchivedProject({ project: p }: { project: Project }) {
  const L = useLabels();
  const navigate = useNavigate();
  const P = inSentence(L("project"));
  return (
    <Page title={p.name} subtitle={`${p.code} · Archived`}>
      <Card>
        <CardBody>
          <EmptyState
            icon={Archive}
            title={`This ${P} is archived`}
            body={`Its import from a schedule file was reverted, so it holds nothing and nothing in it can change. Archived ${inSentence(L("project", "many"))} stay out of the portfolio and the ${P} list, and the code ${p.code} stays reserved.`}
            action={
              <div className="flex flex-wrap justify-center gap-3">
                <Button variant="primary" onClick={() => navigate({ to: "/" })}>
                  Back to the portfolio
                </Button>
                <DeleteProjectButton project={p} />
              </div>
            }
          />
        </CardBody>
      </Card>
    </Page>
  );
}
