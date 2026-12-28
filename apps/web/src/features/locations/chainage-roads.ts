import type { LocationRow } from "@/lib/types";

type Node = Pick<LocationRow, "id" | "parentId" | "name" | "fromChainage" | "toChainage">;

/** What the chainage map draws together: the locations along one run of chainage. */
export interface Road<T> {
  key: string;
  /** The top location it belongs to, or null when the whole project is one run. */
  name: string | null;
  rows: T[];
  from: number;
  to: number;
}

/**
 * The locations with a chainage, split into the roads the chainage map draws. Top locations that follow each other
 * share one run of chainage and are drawn on the same lines. When any two of them use the same chainage (two bypasses
 * that both start at 0+000), one would cover the other, so each top location becomes a road of its own, in tree order.
 */
export function roadsOf<T extends Node>(rows: readonly T[]): Road<T>[] {
  const byId = new Map(rows.map((r) => [r.id, r]));
  const topOf = (r: T): T => {
    let top = r;
    for (let p = r.parentId ? byId.get(r.parentId) : undefined; p; p = p.parentId ? byId.get(p.parentId) : undefined) top = p;
    return top;
  };
  const under = new Map<string, { top: T; rows: T[] }>();
  for (const r of rows) {
    if (r.fromChainage === null || r.toChainage === null) continue;
    const top = topOf(r);
    const group = under.get(top.id) ?? { top, rows: [] };
    group.rows.push(r);
    under.set(top.id, group);
  }
  const road = (key: string, name: string | null, own: T[]): Road<T> => ({
    key,
    name,
    rows: own,
    from: Math.min(...own.map((r) => Number(r.fromChainage))),
    to: Math.max(...own.map((r) => Number(r.toChainage))),
  });
  const roads = [...under.values()].map((g) => road(g.top.id, g.top.name, g.rows));
  if (!roads.length) return [];
  const clash = roads.some((a, i) => roads.slice(i + 1).some((b) => a.from < b.to && b.from < a.to));
  return clash ? roads : [road("all", null, roads.flatMap((r) => r.rows))];
}
