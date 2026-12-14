import { CLASSIFY_ISSUE_KINDS, type ClassifyIssueKind, OUTLINE_ROLES, type OutlineRole, resolveLabel, type ScheduleProject, type VerticalPack } from "@pmis/shared";
import { type LocationHit, type LocationLevelHit, LocationWordMatcher } from "./location-words";

/**
 * The outline classifier of a project import (ADR 0026, plan C3): a pure function of one schedule document project,
 * the vertical pack and the user's role overrides. It proposes an outline role per level, and plans the location
 * tree, the draft BOQ tree, the link text of every activity and the issues to show. It writes nothing.
 */

export { CLASSIFY_ISSUE_KINDS, OUTLINE_ROLES };
export type { ClassifyIssueKind, OutlineRole };
const BOQ_ROLES: ReadonlySet<OutlineRole> = new Set(["boq_group", "boq_item", "sub_item"]);

/**
 * The user's choices. A level role applies to every node at that outline level (1 is the top). A branch role applies
 * inside the branch whose top node has the outline number `under`: to that node itself when `level` is left out, or
 * to every node of that level below it. The most specific choice wins: the deepest branch, then the level, then the
 * proposal.
 */
export interface RoleOverrides {
  levels?: Partial<Record<number, OutlineRole>>;
  branches?: BranchOverride[];
}

export interface BranchOverride {
  under: string;
  level?: number;
  role: OutlineRole;
}

export type ClassifyLabel = (key: string, form?: "one" | "many") => string;

export interface ClassifyInput {
  project: ScheduleProject;
  pack: VerticalPack;
  overrides?: RoleOverrides;
  /** Name of the root location; the schedule project's name when left out. */
  rootName?: string;
  /**
   * The project's existing root location, when it has one (a road project starts with its package): everything is
   * placed below it, and it is not planned again.
   */
  root?: { code: string; name: string; nodeType: string };
  /** Labels for issue messages and created location names; the pack's default labels when left out. */
  label?: ClassifyLabel;
}

/** One node of the file's outline: an activity, or a P6 WBS node (which is not an activity). */
export interface OutlineNode {
  key: string;
  parentKey: string | null;
  /** The schedule activity id, or null for a WBS node. */
  activityId: string | null;
  outlineNumber: string;
  level: number;
  name: string;
  role: OutlineRole;
  /** Where the role came from. */
  roleSource: "proposed" | "level" | "branch";
}

export interface LevelRole {
  level: number;
  role: OutlineRole;
  proposed: OutlineRole;
  nodeCount: number;
  /** Nodes at this level whose own name or codes name a location. */
  locatedCount: number;
}

/** A location to create; the parent is named by code (location import table). */
export interface PlannedLocation {
  code: string;
  name: string;
  nodeType: string;
  parentCode: string | null;
  /** True for a node the classifier added to complete the pack's tree (the root, a building). */
  added: boolean;
}

/** A draft BOQ item: code and name only, no unit, quantity or rate (BOQ import table). */
export interface PlannedBoqItem {
  code: string;
  name: string;
  parentCode: string | null;
  role: "boq_group" | "boq_item" | "sub_item";
  /** The schedule activities (or WBS nodes) it was made from. */
  sourceKeys: string[];
}

/** Every activity of the file, with the link text an activity import takes (`location`, `boqItems`). */
export interface PlannedActivity {
  activityId: string;
  outlineNumber: string;
  name: string;
  summary: boolean;
  role: OutlineRole;
  /** A location code, or null. Summaries never carry links. */
  location: string | null;
  /** BOQ item codes. */
  boqItems: string[];
}


export interface ClassifyIssue {
  kind: ClassifyIssueKind;
  /** Warnings ask the user to look; notes say what was assumed. */
  severity: "warning" | "note";
  message: string;
  activityIds: string[];
}

export interface ClassifyResult {
  levels: LevelRole[];
  outline: OutlineNode[];
  locations: PlannedLocation[];
  boqItems: PlannedBoqItem[];
  activities: PlannedActivity[];
  issues: ClassifyIssue[];
}

interface TreeNode {
  key: string;
  parent: TreeNode | null;
  children: TreeNode[];
  activityId: string | null;
  outlineNumber: string;
  level: number;
  name: string;
  summary: boolean;
  milestone: boolean;
  durationHours: number | undefined;
  /** Locations named by the node itself, at most one per node type (the lowest of a range). */
  own: Map<string, LocationHit>;
}

const norm = (s: string) => s.toLowerCase().replace(/\s+/g, " ").trim();
const quoted = (s: string) => `"${s}"`;

export function classifyOutline(input: ClassifyInput): ClassifyResult {
  const { project, pack } = input;
  const label: ClassifyLabel = input.label ?? ((key, form = "one") => resolveLabel(key, { vertical: pack.key }, form));
  const matcher = new LocationWordMatcher(pack);
  const issues: ClassifyIssue[] = [];
  const roots = buildTree(project);
  const all = flatten(roots);

  // Locations each node names itself: in its name, and through activity codes named after a node type.
  const codeTypes = new Map(project.activityCodes.map((t) => [t.id, { type: matcher.typeNamed(t.name), values: new Map(t.values.map((v) => [v.id, v])) }]));
  const activityById = new Map(project.activities.map((a) => [a.id, a]));
  for (const node of all) {
    const hits = matcher.find(node.name);
    const activity = node.activityId ? activityById.get(node.activityId) : undefined;
    for (const c of activity?.codes ?? []) {
      const t = codeTypes.get(c.typeId);
      const v = t?.values.get(c.valueId);
      if (!t?.type || !v) continue;
      const marker = pack.nodeTypes.find((n) => n.key === t.type)?.words?.markers[0] ?? t.type;
      const found = [`${marker} ${v.code}`, `${v.code} ${marker}`, v.description ?? "", v.code].map((text) => matcher.find(text, t.type!)).find((h) => h.length);
      if (found) hits.push(found[0]!);
    }
    for (const hit of hits) {
      const before = node.own.get(hit.nodeType);
      if (!before) node.own.set(hit.nodeType, hit);
      else if (before.key !== hit.key) {
        // "Ground floor to First Floor" is a range, placed at its lower end (shortcut 93); several locations named
        // otherwise ("Above Terrace (LMR, etc.)") are placed at the highest, which the others qualify.
        const range = isRange(node.name, before.raw, hit.raw);
        const lowerFirst = compareOrder(hit.order, before.order) < 0;
        const chosen = range === lowerFirst ? hit : before;
        const other = chosen === hit ? before : hit;
        node.own.set(hit.nodeType, chosen);
        issues.push({
          kind: range ? "range" : "several_locations",
          severity: "note",
          message: `${quoted(node.name)} names more than one ${label(hit.nodeType, "one").toLowerCase()}; it is placed at the ${range ? "lowest" : "highest"}, ${chosen.name}.`,
          activityIds: node.activityId ? [node.activityId] : [],
        });
        // The end not placed is checked for spelling too ("Tenth floor to Eleven floor").
        if (other.typoOf) {
          issues.push({
            kind: "possible_typo",
            severity: "warning",
            message: `${quoted(other.raw)} in ${quoted(node.name)} may be a misspelling of ${quoted(other.typoOf.name)}.`,
            activityIds: node.activityId ? [node.activityId] : [],
          });
        }
      }
    }
  }

  const levels = proposeLevels(all, input.overrides);
  const roleOf = resolveRoles(all, levels, input.overrides);

  const tree = new LocationTree(pack, input.root ?? { code: null, name: input.rootName ?? project.name, nodeType: pack.rootNodeType }, label);
  const boq = new BoqPlan();
  const activities: PlannedActivity[] = [];

  correctTypos(roots, tree);

  const walk = (node: TreeNode, ctx: { boqCode: string | null; repeated: boolean; chain: Map<string, LocationHit> }) => {
    const role = roleOf.get(node)!.role;
    const chain = new Map(ctx.chain);
    for (const [type, hit] of node.own) chain.set(type, hit);
    if (node.own.size) tree.place(chain, node);
    let next = { ...ctx, chain };
    if (BOQ_ROLES.has(role)) {
      const code = boq.add(node, role as PlannedBoqItem["role"], ctx.boqCode, ctx.repeated);
      next = { boqCode: code, repeated: false, chain };
    } else if (role === "location") {
      next = { ...next, repeated: true };
      if (!node.own.size) {
        issues.push({
          kind: "no_location",
          severity: "warning",
          message: `${quoted(node.name)} sits at a ${label("location", "one").toLowerCase()} level but names no ${label("location", "one").toLowerCase()}.`,
          activityIds: node.activityId ? [node.activityId] : [],
        });
      }
    }
    if (node.activityId) {
      const leaf = !node.summary;
      const items = leaf && next.boqCode ? [next.boqCode] : [];
      const location = !leaf ? null : chain.size ? tree.place(chain, node).code : items.length ? tree.root().code : null;
      activities.push({ activityId: node.activityId, outlineNumber: node.outlineNumber, name: node.name, summary: node.summary, role, location, boqItems: items });
    }
    for (const child of node.children) walk(child, next);
  };
  for (const r of roots) walk(r, { boqCode: null, repeated: false, chain: new Map() });

  issues.push(...boq.duplicateIssues(label), ...tree.spellingIssues(label), ...boqOnlyLines(all, project, label));

  return {
    levels,
    outline: all.map((n) => ({ key: n.key, parentKey: n.parent?.key ?? null, activityId: n.activityId, outlineNumber: n.outlineNumber, level: n.level, name: n.name, ...roleOf.get(n)! })),
    locations: tree.rows(),
    boqItems: boq.rows(),
    activities,
    issues: mergeIssues(issues),
  };
}

/** Each issue once: lines with the same name give the same issue, which then names all their activities. */
function mergeIssues(issues: ClassifyIssue[]): ClassifyIssue[] {
  const byText = new Map<string, ClassifyIssue>();
  for (const i of issues) {
    const key = `${i.kind}|${i.message}`;
    const same = byText.get(key);
    if (!same) byText.set(key, { ...i, activityIds: [...i.activityIds] });
    else same.activityIds.push(...i.activityIds.filter((id) => !same.activityIds.includes(id)));
  }
  return [...byText.values()];
}

/**
 * Takes a misspelt location ("Tird floor") as the level it likely means ("Third floor") when that location is
 * planned from another line anyway, at the same place in the tree; otherwise the misspelling is kept as written.
 */
function correctTypos(roots: TreeNode[], tree: LocationTree) {
  const chainOf = (parent: Map<string, LocationHit>, own: Map<string, LocationHit>) => new Map([...parent, ...own]);
  const planned = new Set<string>();
  const collect = (node: TreeNode, parent: Map<string, LocationHit>) => {
    const chain = chainOf(parent, node.own);
    if (node.own.size && ![...chain.values()].some((h) => h.typoOf)) tree.prefixes(chain).forEach((p) => planned.add(p));
    node.children.forEach((c) => collect(c, chain));
  };
  roots.forEach((r) => collect(r, new Map()));
  const correct = (node: TreeNode, parent: Map<string, LocationHit>) => {
    for (const [type, hit] of node.own) {
      if (!hit.typoOf) continue;
      const fixed: LocationHit = { ...hit, ...hit.typoOf, typoOf: undefined, corrected: true };
      const chain = chainOf(parent, new Map([...node.own, [type, fixed]]));
      if (![...chain.values()].some((h) => h.typoOf) && planned.has(tree.prefixes(chain).at(-1)!)) node.own.set(type, fixed);
    }
    const chain = chainOf(parent, node.own);
    node.children.forEach((c) => correct(c, chain));
  };
  roots.forEach((r) => correct(r, new Map()));
}

/** Rows for the import adapters, keyed by entity and by their definitions' field keys (ADR 0021). */
export interface ImportTables {
  location_node: { code: string; name: string; nodeType: string; parentCode: string | null }[];
  boq_item: { code: string; name: string; parentCode: string | null }[];
  /** The link columns of the activity table, to join on the schedule activity id with the dates and links of the file. */
  activity: { activityId: string; wbs: string; location: string | null; boqItems: string | null }[];
}

export function toImportTables(result: ClassifyResult): ImportTables {
  return {
    location_node: result.locations.map(({ code, name, nodeType, parentCode }) => ({ code, name, nodeType, parentCode })),
    boq_item: result.boqItems.map(({ code, name, parentCode }) => ({ code, name, parentCode })),
    activity: result.activities.map((a) => ({ activityId: a.activityId, wbs: a.outlineNumber, location: a.location, boqItems: a.boqItems.length ? a.boqItems.join(", ") : null })),
  };
}

/** The outline as one tree: MS Project tasks by parent, P6 WBS nodes with their activities under them. */
function buildTree(project: ScheduleProject): TreeNode[] {
  const nodes = new Map<string, TreeNode>();
  const parents = new Map<string, string | null>();
  const make = (key: string, name: string, extra: Partial<TreeNode>): TreeNode => {
    const n: TreeNode = { key, parent: null, children: [], activityId: null, outlineNumber: "", level: 0, name, summary: true, milestone: false, durationHours: undefined, own: new Map(), ...extra };
    nodes.set(key, n);
    return n;
  };
  const wbsNumber = new Map<string, string | undefined>();
  for (const w of [...project.wbs].sort((a, b) => (a.sequence ?? 0) - (b.sequence ?? 0))) {
    make(`wbs:${w.id}`, w.name, {});
    parents.set(`wbs:${w.id}`, w.parentId ? `wbs:${w.parentId}` : null);
    wbsNumber.set(`wbs:${w.id}`, w.path);
  }
  for (const a of project.activities) {
    make(`act:${a.id}`, a.name, { activityId: a.id, summary: a.summary, milestone: a.milestone, durationHours: a.durationHours, outlineNumber: a.outlineNumber ?? "" });
    parents.set(`act:${a.id}`, a.parentId ? `act:${a.parentId}` : a.wbsId ? `wbs:${a.wbsId}` : null);
  }
  const roots: TreeNode[] = [];
  for (const [key, node] of nodes) {
    const parent = parents.get(key) ? nodes.get(parents.get(key)!) : undefined;
    node.parent = parent ?? null;
    (parent ? parent.children : roots).push(node);
  }
  const number = (list: TreeNode[], prefix: string, level: number) =>
    list.forEach((n, i) => {
      n.level = level;
      n.outlineNumber ||= wbsNumber.get(n.key) ?? `${prefix}${i + 1}`;
      number(n.children, `${n.outlineNumber}.`, level + 1);
    });
  number(roots, "", 1);
  return roots;
}

function flatten(roots: TreeNode[]): TreeNode[] {
  const out: TreeNode[] = [];
  const visit = (n: TreeNode) => {
    out.push(n);
    n.children.forEach(visit);
  };
  roots.forEach(visit);
  return out;
}

/**
 * One role per level. A level where at least half the nodes name a location is a location level; the other levels,
 * top down, are BOQ group, BOQ item and sub-item (a lone level is BOQ item), and any deeper are activity only.
 */
function proposeLevels(all: TreeNode[], overrides: RoleOverrides | undefined): LevelRole[] {
  const byLevel = new Map<number, TreeNode[]>();
  for (const n of all) byLevel.set(n.level, [...(byLevel.get(n.level) ?? []), n]);
  const numbers = [...byLevel.keys()].sort((a, b) => a - b);
  const locatedCount = (l: number) => byLevel.get(l)!.filter((n) => n.own.size).length;
  const isLocation = (l: number) => locatedCount(l) * 2 >= byLevel.get(l)!.length && locatedCount(l) > 0;
  // A lone top task over several branches stands for the whole project (MS Project files often have one) when the
  // outline has more levels that are not locations than there are BOQ roles: as a group, sub-items would fall off.
  const top = byLevel.get(1) ?? [];
  const unlocated = numbers.filter((l) => !isLocation(l));
  const wrapper = top.length === 1 && top[0]!.children.filter((c) => c.summary).length >= 2 && unlocated[0] === 1 && unlocated.length > 3;
  const plain = wrapper ? unlocated.slice(1) : unlocated;
  const sequence: OutlineRole[] = plain.length === 1 ? ["boq_item"] : ["boq_group", "boq_item", "sub_item"];
  return numbers.map((level) => {
    const proposed: OutlineRole = wrapper && level === 1 ? "activity_only" : isLocation(level) ? "location" : (sequence[plain.indexOf(level)] ?? "activity_only");
    return { level, proposed, role: overrides?.levels?.[level] ?? proposed, nodeCount: byLevel.get(level)!.length, locatedCount: locatedCount(level) };
  });
}

function resolveRoles(all: TreeNode[], levels: LevelRole[], overrides: RoleOverrides | undefined) {
  const byLevel = new Map(levels.map((l) => [l.level, l]));
  const out = new Map<TreeNode, { role: OutlineRole; roleSource: OutlineNode["roleSource"] }>();
  for (const n of all) {
    let branch: { depth: number; role: OutlineRole } | null = null;
    for (const o of overrides?.branches ?? []) {
      for (let up: TreeNode | null = n; up; up = up.parent) {
        if (up.outlineNumber !== o.under) continue;
        const applies = o.level === undefined ? up === n : o.level === n.level;
        if (applies && (!branch || up.level > branch.depth)) branch = { depth: up.level, role: o.role };
      }
    }
    const l = byLevel.get(n.level)!;
    const chosen = branch ? { role: branch.role, roleSource: "branch" as const } : { role: l.role, roleSource: overrides?.levels?.[n.level] ? ("level" as const) : ("proposed" as const) };
    // At a proposed location level, a task that names no location is a line of the BOQ item above it ("Porch slab"
    // among floors), not a location to place work at.
    if (chosen.role === "location" && chosen.roleSource === "proposed" && !n.own.size) chosen.role = boqRoleBelow(n, out);
    out.set(n, chosen);
  }
  return out;
}

/** The BOQ role a task takes below its nearest BOQ ancestor: an item under a group, a sub-item under an item. */
function boqRoleBelow(n: TreeNode, roles: Map<TreeNode, { role: OutlineRole }>): OutlineRole {
  for (let up = n.parent; up; up = up.parent) {
    const role = roles.get(up)?.role;
    if (role === "boq_group") return "boq_item";
    if (role === "boq_item" || role === "sub_item") return "sub_item";
  }
  return "boq_item";
}

/** Whether two location words of a name are the ends of a range: "Ground floor to First Floor". */
function isRange(name: string, a: string, b: string): boolean {
  const i = name.indexOf(a);
  const j = name.indexOf(b);
  if (i < 0 || j < 0) return false;
  const between = i < j ? name.slice(i + a.length, j) : name.slice(j + b.length, i);
  return /^\s*(to|upto|up to|till|until|-)\s*$/i.test(between);
}

function compareOrder(a: number | string, b: number | string): number {
  if (typeof a === "number" && typeof b === "number") return a - b;
  if (typeof a === "number") return -1;
  if (typeof b === "number") return 1;
  return a.localeCompare(b, undefined, { numeric: true });
}

interface LocNode extends PlannedLocation {
  order: number | string;
  children: LocNode[];
  /** Spellings and the activities that used them, for the issues. */
  spellings: Map<string, Set<string>>;
  /** Misspellings taken as this level and the activities that used them. */
  corrected: Map<string, Set<string>>;
  typoOf?: LocationLevelHit;
  /** The project's own root, which is not planned again. */
  existing?: boolean;
}

/** The planned location tree: the pack's root, the nodes its tree needs between, and every location named. */
class LocationTree {
  private readonly byKey = new Map<string, LocNode>();
  private readonly codes = new Set<string>();
  private readonly types: Map<string, VerticalPack["nodeTypes"][number]>;
  private readonly depth = new Map<string, number>();
  private top: LocNode | null = null;

  constructor(
    private readonly pack: VerticalPack,
    private readonly rootSpec: { code: string | null; name: string; nodeType: string },
    private readonly label: ClassifyLabel,
  ) {
    this.types = new Map(pack.nodeTypes.map((t) => [t.key, t]));
    const queue = [pack.rootNodeType];
    this.depth.set(pack.rootNodeType, 0);
    while (queue.length) {
      const t = queue.shift()!;
      for (const c of this.types.get(t)?.children ?? []) {
        if (!this.depth.has(c)) {
          this.depth.set(c, this.depth.get(t)! + 1);
          queue.push(c);
        }
      }
    }
  }

  root(): LocNode {
    if (!this.top) {
      const { code, name, nodeType } = this.rootSpec;
      this.top = this.node(null, `root`, { nodeType, name, shortCode: "1", order: 0, added: true });
      if (code) {
        this.codes.delete(this.top.code);
        this.top.code = code;
        this.top.existing = true;
        this.codes.add(code);
      }
    }
    return this.top;
  }

  /** The location a chain of named locations (one per node type) stands for, created with its parents when new. */
  place(chain: Map<string, LocationHit>, by: TreeNode): LocNode {
    let at = this.root();
    for (const step of this.steps(chain)) {
      if (step.added) {
        at = this.node(at, step.key, { nodeType: step.added, name: this.label(step.added, "one"), shortCode: "1", order: -1, added: true });
        continue;
      }
      const hit = step.hit!;
      at = this.node(at, hit.key, { nodeType: hit.nodeType, name: hit.name, shortCode: hit.shortCode, order: hit.order, added: false, typoOf: hit.typoOf });
      if (by.activityId) {
        // A spelling taken as the level it likely means is reported as a possible typo, not as a merged name.
        const spellings = hit.corrected ? at.corrected : at.spellings;
        const users = spellings.get(hit.raw) ?? new Set<string>();
        users.add(by.activityId);
        spellings.set(hit.raw, users);
      }
    }
    return at;
  }

  /** The locations from the root a chain stands for, each as the keys of the path to it, shortest first. */
  prefixes(chain: Map<string, LocationHit>): string[] {
    const out = [this.rootSpec.nodeType];
    for (const step of this.steps(chain)) out.push(`${out.at(-1)}|${step.key}`);
    return out;
  }

  /** The nodes below the root a chain passes through: nodes the pack's tree needs between, and the named ones. */
  private steps(chain: Map<string, LocationHit>): { key: string; added?: string; hit?: LocationHit }[] {
    const out: { key: string; added?: string; hit?: LocationHit }[] = [];
    let at = this.rootSpec.nodeType;
    const hits = [...chain.values()].filter((h) => this.depth.has(h.nodeType)).sort((a, b) => this.depth.get(a.nodeType)! - this.depth.get(b.nodeType)!);
    for (const hit of hits) {
      const path = this.pathBetween(at, hit.nodeType);
      if (!path) continue;
      for (const between of path.slice(0, -1)) out.push({ key: `added:${between}`, added: between });
      out.push({ key: hit.key, hit });
      at = hit.nodeType;
    }
    return out;
  }

  rows(): PlannedLocation[] {
    const out: PlannedLocation[] = [];
    const visit = (n: LocNode) => {
      if (!n.existing) out.push({ code: n.code, name: n.name, nodeType: n.nodeType, parentCode: n.parentCode, added: n.added });
      [...n.children].sort((a, b) => compareOrder(a.order, b.order)).forEach(visit);
    };
    if (this.top) visit(this.top);
    return out;
  }

  spellingIssues(label: ClassifyLabel): ClassifyIssue[] {
    const out: ClassifyIssue[] = [];
    const ids = (n: LocNode) => [...new Set([...n.spellings.values()].flatMap((s) => [...s]))];
    for (const n of this.byKey.values()) {
      const spellings = [...n.spellings.keys()];
      if (spellings.length > 1) {
        out.push({ kind: "merged_names", severity: "note", message: `${spellings.map(quoted).join(", ")} were taken as one ${label("location", "one").toLowerCase()}, ${n.name}.`, activityIds: ids(n) });
      }
      if (n.typoOf) out.push({ kind: "possible_typo", severity: "warning", message: `${quoted(n.name)} may be a misspelling of ${quoted(n.typoOf.name)}; it was kept as written.`, activityIds: ids(n) });
      for (const [raw, users] of n.corrected) {
        out.push({ kind: "possible_typo", severity: "warning", message: `${quoted(raw)} may be a misspelling of ${quoted(n.name)}; it was placed at ${n.name}.`, activityIds: [...users] });
      }
    }
    return out;
  }

  /** Node types from below `from` down to `to`, shortest first; null when `to` cannot sit below `from`. */
  private pathBetween(from: string, to: string): string[] | null {
    const prev = new Map<string, string>();
    const queue = [from];
    const seen = new Set([from]);
    while (queue.length) {
      const t = queue.shift()!;
      if (t === to && t !== from) break;
      for (const c of this.types.get(t)?.children ?? []) {
        if (seen.has(c)) continue;
        seen.add(c);
        prev.set(c, t);
        queue.push(c);
      }
    }
    if (!prev.has(to)) return null;
    const path: string[] = [];
    for (let t: string | undefined = to; t && t !== from; t = prev.get(t)) path.unshift(t);
    return path;
  }

  private node(parent: LocNode | null, key: string, v: { nodeType: string; name: string; shortCode: string; order: number | string; added: boolean; typoOf?: LocationLevelHit }): LocNode {
    const fullKey = `${parent?.code ?? ""}|${key}`;
    const existing = this.byKey.get(fullKey);
    if (existing) return existing;
    const prefix = this.types.get(v.nodeType)?.codePrefix ?? v.nodeType.toUpperCase();
    const own = v.added ? `${prefix}${v.shortCode}` : `${prefix}${v.shortCode.replace(/[^A-Za-z0-9]/g, "")}`;
    let code = parent && !parent.added ? `${parent.code}-${own}` : own;
    for (let i = 2; this.codes.has(code); i++) code = v.added ? `${prefix}${i}` : `${own}-${i}`;
    this.codes.add(code);
    const n: LocNode = { code, name: v.name, nodeType: v.nodeType, parentCode: parent?.code ?? null, added: v.added, order: v.order, children: [], spellings: new Map(), corrected: new Map(), typoOf: v.typoOf };
    parent?.children.push(n);
    this.byKey.set(fullKey, n);
    return n;
  }
}

/**
 * The draft BOQ tree. A node's code is its outline number. A node repeated under locations (the same sub-item under
 * every tower) is one item, coded after its parent item in order of first appearance.
 */
class BoqPlan {
  private readonly items: PlannedBoqItem[] = [];
  private readonly codes = new Set<string>();
  private readonly repeatedByName = new Map<string, PlannedBoqItem>();
  private readonly childCount = new Map<string, number>();
  /** Items made from one node each, by parent and name, to find duplicate names. */
  private readonly direct = new Map<string, { item: PlannedBoqItem; activityIds: string[] }[]>();

  add(node: TreeNode, role: PlannedBoqItem["role"], parentCode: string | null, repeated: boolean): string {
    const nameKey = `${parentCode ?? ""}|${norm(node.name)}`;
    if (repeated) {
      const seen = this.repeatedByName.get(nameKey);
      if (seen) {
        seen.sourceKeys.push(node.key);
        return seen.code;
      }
    }
    let code = repeated ? this.nextChild(parentCode) : node.outlineNumber;
    while (this.codes.has(code)) code = this.nextChild(parentCode);
    const item: PlannedBoqItem = { code, name: node.name.trim(), parentCode, role, sourceKeys: [node.key] };
    this.codes.add(code);
    this.items.push(item);
    if (repeated) this.repeatedByName.set(nameKey, item);
    else this.direct.set(nameKey, [...(this.direct.get(nameKey) ?? []), { item, activityIds: node.activityId ? [node.activityId] : [] }]);
    return code;
  }

  rows(): PlannedBoqItem[] {
    return this.items;
  }

  duplicateIssues(label: ClassifyLabel): ClassifyIssue[] {
    return [...this.direct.values()]
      .filter((list) => list.length > 1)
      .map((list) => ({
        kind: "duplicate_name" as const,
        severity: "warning" as const,
        message: `${list.length} ${label("boq_item", "many")} are named ${quoted(list[0]!.item.name)} (${list.map((l) => l.item.code).join(", ")}); they are kept apart.`,
        activityIds: list.flatMap((l) => l.activityIds),
      }));
  }

  private nextChild(parentCode: string | null): string {
    const n = (this.childCount.get(parentCode ?? "") ?? 0) + 1;
    this.childCount.set(parentCode ?? "", n);
    return parentCode ? `${parentCode}.${n}` : String(n);
  }
}

/**
 * Tasks that look like BOQ-only lines: a leaf with no work of its own, that is no duration, and no links to other
 * tasks, such as a staging line priced in the BOQ but never scheduled.
 */
function boqOnlyLines(all: TreeNode[], project: ScheduleProject, label: ClassifyLabel): ClassifyIssue[] {
  const linked = new Set(project.relationships.flatMap((r) => [r.predecessorId, r.successorId]));
  return all
    .filter((n) => n.activityId && !n.summary && !n.milestone && !n.durationHours && !linked.has(n.activityId))
    .map((n) => ({
      kind: "boq_only_line" as const,
      severity: "warning" as const,
      message: `${quoted(n.name)} has no duration and no links; it may be a ${label("boq_item", "one")} line only rather than work to schedule.`,
      activityIds: [n.activityId!],
    }));
}
