import type { LocationRow } from "@/lib/types";

type Node = Pick<LocationRow, "id" | "parentId" | "name" | "nodeType" | "fromChainage" | "toChainage">;

/** What the chainage map draws together: the locations along one run of chainage. */
export interface ChainageRun<T> {
  key: string;
  /** The top location it belongs to, or null when the whole project is one run. */
  name: string | null;
  rows: T[];
  from: number;
  to: number;
}

/**
 * Whether one location would cover the other when both are drawn on the same lines. Each type over a range has a line
 * of its own, so ranges only clash within a type; all points share one line, so they clash at the same chainage.
 */
function covers(a: Node, b: Node): boolean {
  const [aFrom, aTo, bFrom, bTo] = [Number(a.fromChainage), Number(a.toChainage), Number(b.fromChainage), Number(b.toChainage)];
  if (aFrom === aTo && bFrom === bTo) return aFrom === bFrom;
  return a.nodeType === b.nodeType && aFrom < bTo && bFrom < aTo;
}

/**
 * The locations with a chainage, split into the runs the chainage map draws. Top locations that follow each other
 * share one run and are drawn on the same lines. When a location of one would cover a location of another (two bypasses
 * that both start at 0+000), every top location gets a run of its own, in tree order, also those that clash with none:
 * the map then reads one way, with a name and range for each.
 */
export function chainageRuns<T extends Node>(rows: readonly T[]): ChainageRun<T>[] {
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
  const run = (key: string, name: string | null, own: T[]): ChainageRun<T> => ({
    key,
    name,
    rows: own,
    from: Math.min(...own.map((r) => Number(r.fromChainage))),
    to: Math.max(...own.map((r) => Number(r.toChainage))),
  });
  const runs = [...under.values()].map((g) => run(g.top.id, g.top.name, g.rows));
  if (!runs.length) return [];
  const clash = runs.some((a, i) => runs.slice(i + 1).some((b) => a.rows.some((x) => b.rows.some((y) => covers(x, y)))));
  return clash ? runs : [run("all", null, runs.flatMap((r) => r.rows))];
}
