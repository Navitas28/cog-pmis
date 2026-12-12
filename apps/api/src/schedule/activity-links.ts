import { sql } from "drizzle-orm";
import type { DbOrTx, Label } from "../imports/adapter";
import type { LinkCheck } from "./activity-rows";

type NodeRow = { id: string; parent_id: string | null; code: string; name: string; path: string };
type AllocRow = { id: string; node_path: string; item_path: string };

const norm = (s: string) => s.toLowerCase().replace(/\s+/g, " ").trim();
const under = (path: string, root: string) => path === root || path.startsWith(`${root}.`);

/**
 * How an activity's location and BOQ items find the allocations it is linked to (domain model 11), on a project's
 * locations, items and allocations loaded once per import step.
 * Location: a location code, or a name path such as "Parent > Child" matched from the end; covers its subtree.
 * BOQ items: item codes; a parent code covers its sub-items. With both, the allocations of those items in that place.
 */
export class ActivityLinks {
  private constructor(
    private readonly nodes: NodeRow[],
    private readonly items: Map<string, { path: string }>,
    private readonly allocs: AllocRow[],
    private readonly label: Label,
  ) {}

  static async load(db: DbOrTx, tenantId: string, projectId: string, label: Label): Promise<ActivityLinks> {
    const [nodes, items, allocs] = await Promise.all([
      db.execute(sql`select id, parent_id, code, name, path::text as path from location_nodes where project_id = ${projectId} and tenant_id = ${tenantId}`),
      db.execute(sql`select code, path::text as path from boq_items where project_id = ${projectId} and tenant_id = ${tenantId}`),
      db.execute(sql`
        select a.id, n.path::text as node_path, b.path::text as item_path
        from allocations a
        join location_nodes n on n.id = a.location_node_id and n.tenant_id = a.tenant_id
        join boq_items b on b.id = a.boq_item_id and b.tenant_id = a.tenant_id
        where a.project_id = ${projectId} and a.tenant_id = ${tenantId}
      `),
    ]);
    const itemRows = items.rows as { code: string; path: string }[];
    return new ActivityLinks(nodes.rows as NodeRow[], new Map(itemRows.map((i) => [norm(i.code), { path: i.path }])), allocs.rows as AllocRow[], label);
  }

  /** The allocations a location and items name, or the error that stops the row. */
  resolve(location: string | null, codes: readonly string[]): { allocationIds: string[] } | { error: NonNullable<LinkCheck["error"]> } {
    const L = this.label;
    let nodePath: string | null = null;
    if (location) {
      const byCode = this.nodes.filter((n) => norm(n.code) === norm(location));
      const parts = location.split(/\s*[>/]\s*/).map(norm).filter(Boolean);
      const byId = new Map(this.nodes.map((n) => [n.id, n]));
      const chain = (n: NodeRow) => {
        const names: string[] = [];
        for (let c: NodeRow | undefined = n; c; c = c.parent_id ? byId.get(c.parent_id) : undefined) names.unshift(norm(c.name));
        return names;
      };
      const matches = byCode.length
        ? byCode
        : this.nodes.filter((n) => {
            const names = chain(n);
            return parts.length <= names.length && parts.every((p, i) => names[names.length - parts.length + i] === p);
          });
      const what = L("location", "one");
      if (!matches.length) return { error: { field: "location", message: `${what} "${location}" not found. Use a ${what.toLowerCase()} code or a name path such as "Parent > Child".` } };
      if (matches.length > 1) return { error: { field: "location", message: `${what} "${location}" matches ${matches.length} ${L("location", "many").toLowerCase()}. Use its code or a longer path.` } };
      nodePath = matches[0]!.path;
    }
    const unknown = codes.filter((c) => !this.items.has(norm(c)));
    if (unknown.length) return { error: { field: "boqItems", message: `${L("boq_item", "one")} ${unknown.join(", ")} not found.` } };
    const itemPaths = codes.map((c) => this.items.get(norm(c))!.path);
    const found = this.allocs.filter((r) => (!nodePath || under(r.node_path, nodePath)) && (!itemPaths.length || itemPaths.some((p) => under(r.item_path, p))));
    return { allocationIds: found.map((r) => r.id) };
  }

  /** The prepare step's check: an error, or a warning when nothing is assigned there yet so the activity has no value. */
  check(location: string | null, codes: readonly string[], wbs: string): LinkCheck {
    const res = this.resolve(location, codes);
    if ("error" in res) return { error: res.error };
    if (res.allocationIds.length) return { allocationIds: res.allocationIds };
    const what = [codes.length ? `${this.label("boq_item", "one")} ${codes.join(", ")}` : null, location ? `at ${location}` : null].filter(Boolean).join(" ");
    return { allocationIds: [], warning: `nothing of ${what} is assigned to ${this.label("location", "many").toLowerCase()} yet, so ${this.label("activity", "one").toLowerCase()} ${wbs} has no value.` };
  }
}
