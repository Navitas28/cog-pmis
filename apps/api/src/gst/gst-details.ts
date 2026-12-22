import { gstinState } from "@pmis/shared";

/** What the GST records say about a registration, as parties keep it (ADR 0035). Every field may be missing. */
export interface GstDetails {
  legalName: string | null;
  tradeName: string | null;
  address: string | null;
  state: string | null;
  status: string | null;
}

type Json = Record<string, unknown>;
const isObject = (v: unknown): v is Json => typeof v === "object" && v !== null && !Array.isArray(v);
const text = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v.trim() : null);

/** The parts of the principal address, in the order people write an address. `landMark` is left out: the provider fills it with coordinates. */
const ADDRESS_PARTS = ["buildingNumber", "buildingName", "floorNumber", "street", "location", "locality", "district", "stateCode", "pincode"] as const;

/**
 * The details in a lookup answer's `data`, as GST Insights answers `getGSTDetailsUsingGST` (checked against a real
 * answer, 18 December 2026): `data` is a list with one registration holding `legalName`, `tradeName`, `status` and
 * `principalAddress.address` (parts, with the state's name in `stateCode`). `stateJurisdiction` is a tax ward, not a
 * state, and `additionalAddress` lists the other places of business, so neither is used. The state comes from the
 * GSTIN's own state code when the answer gives none. Null when the answer holds no name, so a wrong or empty answer
 * is never stored.
 */
export function mapGstDetails(data: unknown, gstin: string): GstDetails | null {
  const d = Array.isArray(data) ? data[0] : data;
  if (!isObject(d)) return null;
  const legalName = text(d.legalName);
  const tradeName = text(d.tradeName);
  if (!legalName && !tradeName) return null;
  const principal = isObject(d.principalAddress) && isObject(d.principalAddress.address) ? d.principalAddress.address : null;
  const parts = principal ? ADDRESS_PARTS.map((k) => text(principal[k])).filter((p): p is string => !!p) : [];
  const address = parts.filter((p, i) => p !== parts[i - 1]).join(", ");
  return {
    legalName,
    tradeName,
    address: address ? address.slice(0, 500) : null,
    state: (principal && text(principal.stateCode)) || gstinState(gstin),
    status: text(d.status),
  };
}
