import type { Db } from "../client";

export type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];

export interface SeedCtx {
  tenantId: string;
  customerId: string;
  groupId: string;
  /** Membership ids added to the project. */
  members: string[];
  /** More membership ids added to this project only. */
  extraMembers?: string[];
  /** Identity that records site progress. */
  actorId: string;
}

/** "Today" for demo data, so seeded history looks current. */
export const DEMO_TODAY = new Date();

export const day = 86_400_000;
export const iso = (d: Date) => d.toISOString().slice(0, 10);
export const addDays = (d: Date, n: number) => new Date(d.getTime() + n * day);
export const parseIso = (t: string) => new Date(`${t}T00:00:00Z`);

/** Start of today in UTC, so date arithmetic is stable. */
export const todayUtc = () => parseIso(iso(DEMO_TODAY));

/** Fraction of an activity complete on a date if work goes linearly from start to finish. */
export function linearFraction(start: Date, finish: Date, on: Date): number {
  if (on < start) return 0;
  if (on >= finish) return 1;
  return (on.getTime() - start.getTime()) / Math.max(day, finish.getTime() - start.getTime());
}

/** Rounds to 3 decimals and returns as numeric text. */
export const q = (n: number) => (Math.round(n * 1000) / 1000).toFixed(3);

export { rng } from "../../common/random";
