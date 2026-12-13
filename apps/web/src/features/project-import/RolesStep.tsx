import { OUTLINE_ROLES, type OutlineRole, type ProjectImportPreview, type RoleOverridesInput } from "@pmis/shared";
import { ChevronDown, ChevronRight, ChevronsDownUp, ChevronsUpDown, Pencil } from "lucide-react";
import { useMemo, useState } from "react";
import { Button, Card, CardBody, CardHeader, Select } from "@/components/ui";
import { cn } from "@/lib/cn";
import { inSentence, useLabels } from "@/lib/labels";
import { type Branch, type OutlineTreeNode, outlineTree, withBranchRole, withLevelRole } from "./outline";
import { ROLE_CHIP, roleLabel } from "./words";

/**
 * Outline roles (ADR 0026): what each outline level stands for, with a choice per level and per branch. Every change
 * is sent at once and the preview comes back, so the counts above follow each choice.
 */
export function RolesStep({ preview, roles, onChange, readOnly }: { preview: ProjectImportPreview; roles: RoleOverridesInput; onChange: (roles: RoleOverridesInput) => void; readOnly: boolean }) {
  const L = useLabels();
  const tree = useMemo(() => outlineTree(preview.outline), [preview.outline]);
  const examples = useMemo(() => {
    const m = new Map<number, string[]>();
    for (const n of preview.outline) {
      const list = m.get(n.level) ?? [];
      if (list.length < 3 && !list.includes(n.name)) list.push(n.name);
      m.set(n.level, list);
    }
    return m;
  }, [preview.outline]);
  const [open, setOpen] = useState<Set<string>>(() => new Set(preview.outline.filter((n) => n.level < 3).map((n) => n.key)));
  const [editing, setEditing] = useState<string | null>(null);
  const toggle = (key: string) =>
    setOpen((s) => {
      const n = new Set(s);
      if (n.has(key)) n.delete(key);
      else n.add(key);
      return n;
    });
  const parents = preview.outline.filter((n) => preview.outline.some((c) => c.parentKey === n.key)).map((n) => n.key);
  const allOpen = parents.every((k) => open.has(k));

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader title="Outline levels" subtitle={`What each level of the file's outline stands for. Suggested from the file; change a level if it is wrong. All lines are still imported as ${inSentence(L("activity", "many"))}.`} />
        <CardBody>
          <div className="overflow-x-auto rounded-xl border border-line">
            <table className="w-full text-sm" aria-label="Outline levels">
              <thead>
                <tr className="border-b border-line text-left text-[0.8125rem] text-muted">
                  <th className="px-4 py-2.5 font-semibold">Level</th>
                  <th className="px-4 py-2.5 font-semibold">For example</th>
                  <th className="px-4 py-2.5 text-right font-semibold">Lines</th>
                  <th className="w-64 px-4 py-2.5 font-semibold">Stands for</th>
                </tr>
              </thead>
              <tbody>
                {preview.levels.map((lv) => {
                  const unplaced = lv.role === "location" && lv.proposed === "location" ? lv.nodeCount - lv.locatedCount : 0;
                  return (
                    <tr key={lv.level} className="border-b border-line last:border-b-0">
                      <td className="px-4 py-3 font-medium">{lv.level}</td>
                      <td className="px-4 py-3">
                        <p className="max-w-xl truncate text-ink">{(examples.get(lv.level) ?? []).join(", ")}</p>
                        {unplaced > 0 && (
                          <p className="mt-0.5 text-[0.8125rem] text-muted">
                            {unplaced} of {lv.nodeCount} name no known {inSentence(L("location"))}, so they are taken as lines of the item above them.
                          </p>
                        )}
                      </td>
                      <td className="tabular px-4 py-3 text-right text-muted">{lv.nodeCount.toLocaleString("en-IN")}</td>
                      <td className="px-4 py-3">
                        <Select
                          aria-label={`Level ${lv.level} stands for`}
                          value={lv.role}
                          disabled={readOnly}
                          onChange={(e) => onChange(withLevelRole(roles, lv.level, e.target.value as OutlineRole, lv.proposed))}
                          className={cn("h-9", lv.role !== lv.proposed && "border-brand-500")}
                        >
                          {OUTLINE_ROLES.map((r) => (
                            <option key={r} value={r}>
                              {roleLabel(r, L)}
                              {r === lv.proposed ? " (suggested)" : ""}
                            </option>
                          ))}
                        </Select>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </CardBody>
      </Card>

      <Card>
        <CardHeader
          title="Outline"
          subtitle="Each line with the role it gets. Where one branch differs from the rest of its level, change that branch only."
          actions={
            parents.length > 0 && (
              <Button size="sm" variant="ghost" onClick={() => setOpen(allOpen ? new Set() : new Set(parents))}>
                {allOpen ? <ChevronsDownUp className="size-4" /> : <ChevronsUpDown className="size-4" />}
                {allOpen ? "Collapse all" : "Expand all"}
              </Button>
            )
          }
        />
        <CardBody>
          <div role="tree" aria-label="Outline" className="overflow-hidden rounded-xl border border-line">
            {tree.map((n) => (
              <OutlineRow key={n.key} node={n} depth={0} open={open} toggle={toggle} editing={editing} setEditing={setEditing} roles={roles} onChange={onChange} readOnly={readOnly} />
            ))}
          </div>
        </CardBody>
      </Card>
    </div>
  );
}

function OutlineRow({
  node,
  depth,
  open,
  toggle,
  editing,
  setEditing,
  roles,
  onChange,
  readOnly,
}: {
  node: OutlineTreeNode;
  depth: number;
  open: Set<string>;
  toggle: (key: string) => void;
  editing: string | null;
  setEditing: (key: string | null) => void;
  roles: RoleOverridesInput;
  onChange: (roles: RoleOverridesInput) => void;
  readOnly: boolean;
}) {
  const L = useLabels();
  const hasChildren = node.children.length > 0;
  const isOpen = open.has(node.key);
  const isEditing = editing === node.key;
  const source = node.roleSource === "branch" ? "set for this branch" : node.roleSource === "level" ? `set for level ${node.level}` : "suggested";
  return (
    <div role="treeitem" aria-expanded={hasChildren ? isOpen : undefined} aria-selected={false} aria-label={`${node.outlineNumber} ${node.name}`}>
      <div className={cn("group flex items-center gap-2 border-b border-line py-2 pr-3 text-sm", isEditing ? "bg-brand-50" : "hover:bg-slate-50")} style={{ paddingLeft: `${0.75 + depth * 1.25}rem` }}>
        {hasChildren ? (
          <button type="button" onClick={() => toggle(node.key)} className="grid size-6 shrink-0 place-items-center rounded-md text-muted hover:bg-slate-200 hover:text-ink" aria-label={isOpen ? "Collapse" : "Expand"}>
            {isOpen ? <ChevronDown className="size-4" /> : <ChevronRight className="size-4" />}
          </button>
        ) : (
          <span className="size-6 shrink-0" />
        )}
        <span className="tabular w-20 shrink-0 text-[0.8125rem] text-muted">{node.outlineNumber}</span>
        <span className="min-w-0 flex-1 truncate text-ink">{node.name}</span>
        <span className="flex w-36 shrink-0">
          <span className={cn("rounded-full px-2.5 py-0.5 text-[0.8125rem] font-medium", ROLE_CHIP[node.role])}>{roleLabel(node.role, L)}</span>
        </span>
        <span className={cn("hidden w-36 shrink-0 text-[0.8125rem] lg:block", node.roleSource === "proposed" ? "text-muted" : "font-medium text-brand-700")}>{source}</span>
        {!readOnly && (
          <button
            type="button"
            onClick={() => setEditing(isEditing ? null : node.key)}
            className={cn("grid size-7 shrink-0 place-items-center rounded-md hover:bg-white hover:text-brand-600", isEditing ? "bg-white text-brand-600" : "text-slate-400 group-hover:text-brand-600")}
            aria-label={`Change role: ${node.name}`}
          >
            <Pencil className="size-3.5" />
          </button>
        )}
      </div>
      {isEditing && <BranchEditor node={node} depth={depth} roles={roles} onChange={onChange} onClose={() => setEditing(null)} />}
      {hasChildren &&
        isOpen &&
        node.children.map((c) => <OutlineRow key={c.key} node={c} depth={depth + 1} open={open} toggle={toggle} editing={editing} setEditing={setEditing} roles={roles} onChange={onChange} readOnly={readOnly} />)}
    </div>
  );
}

/** The branch choices of one line: its own role, and the role of each level below it. */
function BranchEditor({ node, depth, roles, onChange, onClose }: { node: OutlineTreeNode; depth: number; roles: RoleOverridesInput; onChange: (roles: RoleOverridesInput) => void; onClose: () => void }) {
  const L = useLabels();
  const below = useMemo(() => {
    const levels = new Set<number>();
    const walk = (n: OutlineTreeNode) => n.children.forEach((c) => (levels.add(c.level), walk(c)));
    walk(node);
    return [...levels].sort((a, b) => a - b);
  }, [node]);
  const choice = (b: Branch) => roles.branches.find((x) => x.under === b.under && x.level === b.level)?.role ?? "";
  const row = (label: string, b: Branch) => (
    <label key={`${b.under}:${b.level ?? ""}`} className="flex items-center justify-between gap-4">
      <span className="text-sm text-ink">{label}</span>
      <Select aria-label={label} value={choice(b)} onChange={(e) => onChange(withBranchRole(roles, b, (e.target.value || null) as OutlineRole | null))} className="h-9 w-60">
        <option value="">As its level</option>
        {OUTLINE_ROLES.map((r) => (
          <option key={r} value={r}>
            {roleLabel(r, L)}
          </option>
        ))}
      </Select>
    </label>
  );
  return (
    <div className="border-b border-line bg-brand-50/60 py-4 pr-4" style={{ paddingLeft: `${3.25 + depth * 1.25}rem` }}>
      <div className="max-w-xl space-y-2.5">
        {row("This line", { under: node.outlineNumber })}
        {below.map((lv) => row(`Level ${lv} lines in this branch`, { under: node.outlineNumber, level: lv }))}
      </div>
      <div className="mt-3 flex max-w-xl justify-end">
        <Button size="sm" variant="ghost" onClick={onClose}>
          Done
        </Button>
      </div>
    </div>
  );
}
