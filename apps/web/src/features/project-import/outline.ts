/**
 * Pure logic of the project import wizard (ADR 0026, domain model 20.5): the outline as a tree, the person's outline
 * role choices as the `PUT .../roles` body, and the preview grouped the way the screens show it.
 */
import type { ClassifyIssueKind, OutlineRole, ProjectImportIssue, ProjectImportPreview, ProjectImportView, RoleOverridesInput } from "@pmis/shared";

export type OutlineNode = ProjectImportPreview["outline"][number];
export interface OutlineTreeNode extends OutlineNode {
  children: OutlineTreeNode[];
}

/** The outline as a tree, in file order. A node whose parent is missing is kept at the top. */
export function outlineTree(outline: OutlineNode[]): OutlineTreeNode[] {
  const byKey = new Map<string, OutlineTreeNode>(outline.map((n) => [n.key, { ...n, children: [] }]));
  const roots: OutlineTreeNode[] = [];
  for (const n of byKey.values()) {
    const parent = n.parentKey ? byKey.get(n.parentKey) : undefined;
    (parent ? parent.children : roots).push(n);
  }
  return roots;
}

/** The choices with a level's role set; the suggested role needs no choice, so choosing it drops the level's. */
export function withLevelRole(roles: RoleOverridesInput, level: number, role: OutlineRole, proposed: OutlineRole): RoleOverridesInput {
  const levels = Object.fromEntries(Object.entries(roles.levels).filter(([l]) => l !== String(level)));
  if (role !== proposed) levels[String(level)] = role;
  return { levels, branches: roles.branches };
}

/** A branch: the node with outline number `under` itself, or every node of `level` below it. */
export interface Branch {
  under: string;
  level?: number;
}

/** The choices with a branch's role set, replacing the one before for the same branch; null clears it. */
export function withBranchRole(roles: RoleOverridesInput, branch: Branch, role: OutlineRole | null): RoleOverridesInput {
  const branches = roles.branches.filter((b) => !(b.under === branch.under && b.level === branch.level));
  if (role) branches.push(branch.level === undefined ? { under: branch.under, role } : { under: branch.under, level: branch.level, role });
  return { levels: roles.levels, branches };
}

/** The order kinds are shown in: what most likely needs a fix in the file first. */
const KIND_ORDER: ClassifyIssueKind[] = ["possible_typo", "duplicate_name", "merged_names", "boq_only_line", "several_locations", "range", "no_location"];

export interface IssueGroup {
  kind: ClassifyIssueKind;
  severity: ProjectImportIssue["severity"];
  issues: ProjectImportIssue[];
}

/** The preview's issues by kind, groups with a warning first; a message given twice is shown once. */
export function issueGroups(issues: ProjectImportIssue[]): IssueGroup[] {
  const groups = new Map<ClassifyIssueKind, IssueGroup>();
  for (const i of issues) {
    const g = groups.get(i.kind) ?? { kind: i.kind, severity: "note", issues: [] };
    groups.set(i.kind, g);
    if (i.severity === "warning") g.severity = "warning";
    const same = g.issues.find((x) => x.message === i.message);
    if (same) same.activityIds = [...same.activityIds, ...i.activityIds.filter((id) => !same.activityIds.includes(id))];
    else g.issues.push({ ...i, activityIds: [...i.activityIds] });
  }
  const rank = (g: IssueGroup) => (g.severity === "warning" ? 0 : 100) + KIND_ORDER.indexOf(g.kind);
  return [...groups.values()].sort((a, b) => rank(a) - rank(b));
}

export type WizardStage = "converting" | "convert_failed" | "pick" | "review" | "committing" | "commit_failed" | "committed" | "reverted";

/** The step the wizard shows for an import, from its status. */
export function wizardStage(v: Pick<ProjectImportView, "status" | "converted" | "needsProject" | "preview">): WizardStage {
  if (v.needsProject) return "pick";
  switch (v.status) {
    case "uploaded":
      return "converting";
    case "previewed":
      return "review";
    case "failed":
      return v.preview ? "commit_failed" : "convert_failed";
    default:
      return v.status;
  }
}

export type PreviewLocation = ProjectImportPreview["locations"][number];
export interface LocationTreeNode extends PreviewLocation {
  children: LocationTreeNode[];
}

/** The location tree to create, nested by parent code. */
export function locationTree(locations: PreviewLocation[]): LocationTreeNode[] {
  const byCode = new Map<string, LocationTreeNode>(locations.map((l) => [l.code, { ...l, children: [] }]));
  const roots: LocationTreeNode[] = [];
  for (const l of byCode.values()) {
    const parent = l.parentCode ? byCode.get(l.parentCode) : undefined;
    (parent ? parent.children : roots).push(l);
  }
  return roots;
}
