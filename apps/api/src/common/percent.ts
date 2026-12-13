/**
 * Percents sent to screens keep four decimals, so the screen's own rounding to one decimal is the only one that shows.
 * Rounding to two decimals first turned 23 of 124 (18.548%) into 18.55, shown as 18.6%.
 */
export const roundPercent = (p: number) => Math.round(p * 10_000) / 10_000;

/** A share (0 to 1) as a percent. */
export const percentOfShare = (share: number) => roundPercent(share * 100);

/** Part of whole as a percent; null when the whole is zero. */
export const percentOf = (part: number, whole: number) => (whole > 0 ? percentOfShare(part / whole) : null);
