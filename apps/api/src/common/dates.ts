/** Today as an ISO date "YYYY-MM-DD" in UTC. */
export const today = () => new Date().toISOString().slice(0, 10);
/** Today as an ISO date in an IANA timezone, for dates of work at a site. */
export const todayIn = (timeZone: string) => new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
/** An ISO date as people read it: "2026-12-15" as "15 Dec 2026". */
export const formatDate = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
