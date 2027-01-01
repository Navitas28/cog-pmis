/**
 * Exact arithmetic on decimal strings (quantities have 4 decimals, rates 2, their products 6), through BigInt and
 * never floating point (CLAUDE.md: money and quantities are never floats). Shared so screens compute the same values
 * as the API.
 */
const SCALE = 6;
const ONE = 10n ** BigInt(SCALE);

function toScaled(v: string): bigint {
  const t = v.trim();
  if (!/^[-+]?\d*(\.\d*)?$/.test(t) || t === "" || t === "-" || t === "+") throw new Error(`Not a decimal: ${v}`);
  const negative = t.startsWith("-");
  const [int = "", frac = ""] = t.replace(/^[-+]/, "").split(".");
  if (frac.length > SCALE && /[1-9]/.test(frac.slice(SCALE))) throw new Error(`Too many decimals: ${v}`);
  const n = BigInt(int || "0") * ONE + BigInt((frac.slice(0, SCALE) || "").padEnd(SCALE, "0") || "0");
  return negative ? -n : n;
}

function fromScaled(n: bigint): string {
  const negative = n < 0n;
  const a = negative ? -n : n;
  const int = (a / ONE).toString();
  const frac = (a % ONE).toString().padStart(SCALE, "0").replace(/0+$/, "");
  return `${negative && a !== 0n ? "-" : ""}${int}${frac ? `.${frac}` : ""}`;
}

/** n / d rounded half away from zero (d > 0). */
function divRound(n: bigint, d: bigint): bigint {
  const negative = n < 0n;
  const a = negative ? -n : n;
  const q = (a + d / 2n) / d;
  return negative ? -q : q;
}

/** Rescales an integer at `from` decimal places to `to` places (to <= from), rounding half away from zero. */
function rescale(n: bigint, from: number, to: number): bigint {
  return divRound(n, 10n ** BigInt(from - to));
}

/** Thousands commas in the Indian (1,00,000) or the international (100,000) grouping. */
const GROUPED = /^-?([1-9]\d{0,2}(,\d{3})+|[1-9]\d?(,\d{2})*,\d{3})(\.\d*)?$/;

/**
 * A typed number without its thousands commas. A comma anywhere else stays, so the number is refused rather than
 * guessed: "1,5" may well mean one and a half.
 */
export const ungroup = (v: string): string => {
  const t = v.trim();
  return GROUPED.test(t) ? t.replaceAll(",", "") : t;
};

/** A typed number, with or without thousands commas, for the APIs that take numbers; NaN when it is not one. */
export const typedNumber = (v: string): number => {
  const t = ungroup(v);
  return /^-?(\d+(\.\d*)?|\.\d+)$/.test(t) ? Number(t) : NaN;
};

/** Exact arithmetic on decimal strings with up to 6 decimals. */
export const decimal = {
  add: (a: string, b: string) => fromScaled(toScaled(a) + toScaled(b)),
  sub: (a: string, b: string) => fromScaled(toScaled(a) - toScaled(b)),
  /** Product of a quantity (4 decimals) and a rate (2 decimals), exact. */
  mul: (a: string, b: string) => fromScaled((toScaled(a) * toScaled(b)) / ONE),
  neg: (a: string) => fromScaled(-toScaled(a)),
  abs: (a: string) => {
    const n = toScaled(a);
    return fromScaled(n < 0n ? -n : n);
  },
  cmp: (a: string, b: string): -1 | 0 | 1 => {
    const x = toScaled(a);
    const y = toScaled(b);
    return x < y ? -1 : x > y ? 1 : 0;
  },
  /** Normal form: no trailing zeros, no leading plus. */
  norm: (a: string) => fromScaled(toScaled(a)),
  sum: (values: string[]) => fromScaled(values.reduce((t, v) => t + toScaled(v), 0n)),
  /** Rounded half away from zero to `places` decimals (at most 6). */
  round: (a: string, places: number) => fromScaled(rescale(toScaled(a), SCALE, places) * 10n ** BigInt(SCALE - places)),
  /** `percent` percent of an amount, rounded to `places` decimals (paise by default). */
  percentOf: (amount: string, percent: string, places = 2) => fromScaled(rescale(toScaled(amount) * toScaled(percent), 2 * SCALE + 2, places) * 10n ** BigInt(SCALE - places)),
  /**
   * `numerator / denominator` of an amount (whole numbers, denominator > 0), rounded once to `places` decimals (paise
   * by default). Used to spread money over months by a share of days without floating point.
   */
  fraction: (amount: string, numerator: number, denominator: number, places = 2) => {
    if (!Number.isSafeInteger(numerator) || !Number.isSafeInteger(denominator) || denominator <= 0) throw new Error(`Not a fraction: ${numerator}/${denominator}`);
    const n = toScaled(amount) * BigInt(numerator) * 10n ** BigInt(places);
    return fromScaled(divRound(n, BigInt(denominator) * ONE) * 10n ** BigInt(SCALE - places));
  },
  /** `part` as a whole-number percent of `whole` (above 0), rounded, without floating point. */
  percentage: (part: string, whole: string): number => {
    const w = toScaled(whole);
    if (w <= 0n) throw new Error(`Not a whole: ${whole}`);
    return Number(divRound(toScaled(part) * 100n, w));
  },
  /** Exact product of several factors (measurement dimensions), rounded to `places` decimals. */
  product: (factors: string[], places: number) => {
    const n = factors.reduce((p, f) => p * toScaled(f), 1n);
    return fromScaled(rescale(n, SCALE * factors.length, places) * 10n ** BigInt(SCALE - places));
  },
};
