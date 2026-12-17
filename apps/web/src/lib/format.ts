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

/** A unit rate: rupees with paise, since rates are kept to two decimals. */
export function formatRate(value: number | string): string {
  const v = Number(value);
  if (!Number.isFinite(v)) return "-";
  return `${v < 0 ? "-" : ""}₹${Math.abs(v).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

/** A count of things, with Indian digit grouping: 10,000. */
export function formatCount(n: number): string {
  return n.toLocaleString("en-IN");
}

export function formatQty(value: number | string | null | undefined, digits = 2): string {
  if (value === null || value === undefined || value === "") return "-";
  const v = Number(value);
  if (!Number.isFinite(v)) return "-";
  return v.toLocaleString("en-IN", { maximumFractionDigits: digits });
}

/** Today in the browser, as YYYY-MM-DD: the day at the site for dates people enter. Never the UTC date, a day behind in India before 05:30. */
export function todayIso(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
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

/** A past moment for "last used" columns: "Just now", "5 minutes ago", "3 hours ago", then the date. */
export function formatTimeAgo(iso: string, now = Date.now()): string {
  const minutes = Math.floor((now - new Date(iso).getTime()) / 60_000);
  if (minutes < 1) return "Just now";
  const rtf = new Intl.RelativeTimeFormat("en-IN", { numeric: "always" });
  if (minutes < 60) return rtf.format(-minutes, "minute");
  if (minutes < 24 * 60) return rtf.format(-Math.floor(minutes / 60), "hour");
  return formatDate(iso);
}

/** Date and time, for tooltips. */
export function formatDateTime(iso: string): string {
  return new Date(iso).toLocaleString("en-IN", { day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit" });
}

/** A file size: "1.4 MB", or whole kilobytes below a megabyte ("21 KB"), never "0 MB". */
export const formatBytes = (n: number) => (n >= 1024 * 1024 ? `${(n / 1024 / 1024).toLocaleString("en-IN", { maximumFractionDigits: 1 })} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);
