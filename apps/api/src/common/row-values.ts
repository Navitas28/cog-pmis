/** Nullable column values of raw SQL rows: null (or a missing column) stays null, anything else is converted. */

/** A text value, or null. */
export const strOrNull = (v: unknown): string | null => (v === null || v === undefined ? null : String(v));

/** A number (from a numeric or float column), or null. */
export const numOrNull = (v: unknown): number | null => (v === null || v === undefined ? null : Number(v));

/** Parsed JSON text (such as ST_AsGeoJSON), or null. */
export const jsonOrNull = (v: unknown) => (v === null || v === undefined ? null : JSON.parse(String(v)));
