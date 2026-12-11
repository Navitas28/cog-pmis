/** Indian number formatting: values in crore (Cr) or lakh (L) for headline figures. */
export function formatMoneyShort(value: number | string, currency = "INR"): string {
  const v = Number(value);
  if (!Number.isFinite(v)) return "-";
  if (currency !== "INR") return new Intl.NumberFormat("en", { style: "currency", currency, notation: "compact" }).format(v);
  const abs = Math.abs(v);
  const sign = v < 0 ? "-" : "";
  if (abs >= 1e7) return `${sign}₹${(abs / 1e7).toFixed(2)} Cr`;
  if (abs >= 1e5) return `${sign}₹${(abs / 1e5).toFixed(2)} L`;
  return `${sign}₹${Math.round(abs).toLocaleString("en-IN")}`;
}

export function formatMoney(value: number | string): string {
  const v = Number(value);
  if (!Number.isFinite(v)) return "-";
  return `${v < 0 ? "-" : ""}₹${Math.abs(v).toLocaleString("en-IN", { maximumFractionDigits: 0 })}`;
}

export function formatQty(value: number | string | null | undefined, digits = 2): string {
  if (value === null || value === undefined || value === "") return "-";
  const v = Number(value);
  if (!Number.isFinite(v)) return "-";
  return v.toLocaleString("en-IN", { maximumFractionDigits: digits });
}

export function formatDate(iso: string | null | undefined): string {
  if (!iso) return "-";
  const d = new Date(iso.length === 10 ? `${iso}T00:00:00` : iso);
  return d.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });
}

export function formatPercent(v: number | string | null | undefined, digits = 1): string {
  if (v === null || v === undefined) return "-";
  const n = Number(v);
  return Number.isFinite(n) ? `${n.toFixed(digits)}%` : "-";
}
