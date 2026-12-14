import { todayIn } from "../../common/dates";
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

export const day = 86_400_000;
export const iso = (d: Date) => d.toISOString().slice(0, 10);
export const addDays = (d: Date, n: number) => new Date(d.getTime() + n * day);
export const parseIso = (t: string) => new Date(`${t}T00:00:00Z`);

/** The timezone of the demo projects (the column default): their history is dated by the day at the site. */
export const DEMO_TIMEZONE = "Asia/Kolkata";

/** Start of today at the demo sites, as UTC midnight so date arithmetic is stable. Never the UTC date, a day behind before 05:30 IST. */
export const todayUtc = () => parseIso(todayIn(DEMO_TIMEZONE));

/** Fraction of an activity complete on a date if work goes linearly from start to finish. */
export function linearFraction(start: Date, finish: Date, on: Date): number {
  if (on < start) return 0;
  if (on >= finish) return 1;
  return (on.getTime() - start.getTime()) / Math.max(day, finish.getTime() - start.getTime());
}

/** Rounds to 3 decimals and returns as numeric text. */
export const q = (n: number) => (Math.round(n * 1000) / 1000).toFixed(3);

export { rng } from "../../common/random";
