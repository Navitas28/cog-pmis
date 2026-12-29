const FIRST_MS = 5_000;
const LONGEST_MS = 120_000;

/**
 * How long until the Parties list looks again while the background GST fetch has parties pending: 5 seconds at first,
 * doubling with every load up to 2 minutes, because on a used-up plan the fetch can wait for weeks and an open page
 * should not ask all that time. Counted from when a party last became pending, so a new import is followed closely
 * again, however often the list was loaded before. False when nothing is pending.
 *
 * `loads` is the query's count of loads. Asking again for the same load gives the same answer.
 */
export function pendingRefetch(): (pendingIds: readonly string[], loads: number) => number | false {
  let known = new Set<string>();
  let since = 0;
  return (pendingIds, loads) => {
    // A count below `since` is a query that left the cache and started again.
    if (loads < since || pendingIds.some((id) => !known.has(id))) since = loads;
    known = new Set(pendingIds);
    return pendingIds.length ? Math.min(LONGEST_MS, FIRST_MS * 2 ** Math.min(loads - since, 5)) : false;
  };
}
