/** Indian number formatting: values in crore (Cr) or lakh (L) for headline figures, the same on screens and in the assistant. */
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
