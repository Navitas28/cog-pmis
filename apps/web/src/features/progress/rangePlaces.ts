import type { AllocationRow, LocationRow } from "@/lib/types";

/** The ids of a location and of every location above it. */
export function lineage(locations: Pick<LocationRow, "id" | "parentId">[]): (id: string) => string[] {
  const parentOf = new Map(locations.map((l) => [l.id, l.parentId]));
  return (id) => {
    const ids: string[] = [];
    for (let n: string | null | undefined = id; n && parentOf.has(n); n = parentOf.get(n)) ids.push(n);
    return ids;
  };
}

/** The locations with any of this work at or below them, in the order given. */
export function placesWithWork<T extends Pick<LocationRow, "id" | "parentId">>(locations: T[], work: Pick<AllocationRow, "locationNodeId">[]): T[] {
  const up = lineage(locations);
  const keep = new Set([...new Set(work.map((a) => a.locationNodeId))].flatMap(up));
  return locations.filter((l) => keep.has(l.id));
}

/** True when part of the range lies outside the location's own chainage, so that part could not be recorded there. */
export function goesPast(place: Pick<LocationRow, "fromChainage" | "toChainage">, from: number, to: number): boolean {
  if (place.fromChainage === null || place.toChainage === null) return false;
  return from < Number(place.fromChainage) || to > Number(place.toChainage);
}
