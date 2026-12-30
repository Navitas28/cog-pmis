export interface SpanNode {
  id: string;
  parentId: string | null;
  start: string | null;
  finish: string | null;
}

/** The dates of every activity of a schedule, by id: its own, or for one with activities under it, the span of those. */
export function summarySpans(nodes: readonly SpanNode[]): Map<string, { start: string | null; finish: string | null }> {
  const children = new Map<string, SpanNode[]>();
  for (const n of nodes) if (n.parentId) children.set(n.parentId, [...(children.get(n.parentId) ?? []), n]);
  const out = new Map<string, { start: string | null; finish: string | null }>();
  const spanOf = (n: SpanNode): { start: string | null; finish: string | null } => {
    const known = out.get(n.id);
    if (known) return known;
    const kids = children.get(n.id)?.map(spanOf);
    const starts = kids?.flatMap((k) => k.start ?? []).sort();
    const finishes = kids?.flatMap((k) => k.finish ?? []).sort();
    const span = kids ? { start: starts![0] ?? null, finish: finishes!.at(-1) ?? null } : { start: n.start, finish: n.finish };
    out.set(n.id, span);
    return span;
  };
  nodes.forEach(spanOf);
  return out;
}
