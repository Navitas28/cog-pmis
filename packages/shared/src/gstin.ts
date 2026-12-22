/**
 * GSTIN, the 15-character GST registration number (domain model 6): two digits of state code, the holder's PAN, an
 * entity number, "Z" and a check character. Checked here without any lookup, so a wrong number is caught before it
 * costs a call to the lookup provider (ADR 0035).
 */

/** The shape of a GSTIN, upper case. The database's unique index uses the same pattern (parties_tenant_gstin). */
export const GSTIN_SHAPE = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;
const SHAPE = GSTIN_SHAPE;
const CHARS = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ";

/** GST state and union territory codes, the first two digits of a GSTIN. */
export const GST_STATE_CODES: Readonly<Record<string, string>> = {
  "01": "Jammu and Kashmir",
  "02": "Himachal Pradesh",
  "03": "Punjab",
  "04": "Chandigarh",
  "05": "Uttarakhand",
  "06": "Haryana",
  "07": "Delhi",
  "08": "Rajasthan",
  "09": "Uttar Pradesh",
  "10": "Bihar",
  "11": "Sikkim",
  "12": "Arunachal Pradesh",
  "13": "Nagaland",
  "14": "Manipur",
  "15": "Mizoram",
  "16": "Tripura",
  "17": "Meghalaya",
  "18": "Assam",
  "19": "West Bengal",
  "20": "Jharkhand",
  "21": "Odisha",
  "22": "Chhattisgarh",
  "23": "Madhya Pradesh",
  "24": "Gujarat",
  "26": "Dadra and Nagar Haveli and Daman and Diu",
  "27": "Maharashtra",
  "29": "Karnataka",
  "30": "Goa",
  "31": "Lakshadweep",
  "32": "Kerala",
  "33": "Tamil Nadu",
  "34": "Puducherry",
  "35": "Andaman and Nicobar Islands",
  "36": "Telangana",
  "37": "Andhra Pradesh",
  "38": "Ladakh",
  "97": "Other Territory",
  "99": "Centre Jurisdiction",
};

/** A GSTIN as it is stored: no spaces, upper case. */
export const normalizeGstin = (s: string): string => s.replace(/\s+/g, "").toUpperCase();

/** Whether text has the shape of a GSTIN (any tax id of another kind, such as a PAN, does not). */
export const looksLikeGstin = (s: string): boolean => SHAPE.test(normalizeGstin(s));

/** The check character a GSTIN's first 14 characters call for (the GST network's mod-36 rule). */
export function gstinCheckChar(first14: string): string {
  let sum = 0;
  for (let i = 0; i < 14; i++) {
    const v = CHARS.indexOf(first14[i]!) * (i % 2 === 0 ? 1 : 2);
    sum += Math.floor(v / 36) + (v % 36);
  }
  return CHARS[(36 - (sum % 36)) % 36]!;
}

/** Whether a GSTIN has the right shape, a known state code and the right check character. */
export function isValidGstin(s: string): boolean {
  const g = normalizeGstin(s);
  return SHAPE.test(g) && g.slice(0, 2) in GST_STATE_CODES && gstinCheckChar(g.slice(0, 14)) === g[14];
}

/** The state a GSTIN is registered in, from its state code; null for an unknown code. */
export const gstinState = (s: string): string | null => GST_STATE_CODES[normalizeGstin(s).slice(0, 2)] ?? null;

/** What a party shows when its GSTIN fails the check digit (computed, never stored: the number alone says it). */
export const GSTIN_CHECK_PROBLEM = "The GSTIN fails its check digit. Check it for a typing mistake.";
/** What a party shows when its GSTIN field holds something that is not a GSTIN (a PAN, a short number, a name). */
export const NOT_A_GSTIN_PROBLEM = "This is not a GSTIN. A GSTIN has 15 characters, for example 27AAACL6442L1ZA.";

/**
 * The problem a party shows for its GSTIN without any lookup: a value that is not a GSTIN at all, or one that fails
 * its check digit. Null for a blank value and for a good GSTIN.
 */
export function gstinProblemOf(gstin: string | null): string | null {
  if (!gstin || !gstin.trim()) return null;
  if (!looksLikeGstin(gstin)) return NOT_A_GSTIN_PROBLEM;
  return isValidGstin(gstin) ? null : GSTIN_CHECK_PROBLEM;
}
