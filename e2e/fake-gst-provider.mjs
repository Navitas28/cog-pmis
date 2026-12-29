/**
 * A stand-in for the GST lookup provider, loaded into the end-to-end API only (`node --import`, playwright.config.ts), so
 * the background fetch of GST details (ADR 0035) can be tested without the real provider, its key or its monthly plan.
 * It answers the provider's own URL and nothing else: every other request goes on to the real fetch.
 *
 *   GSTINs starting 11  - a registration (cancelled when they start 11AAPFC, to show a problem).
 *   any other GSTIN     - "No GST Details found", the provider's answer for an unknown number.
 *   the flag file       - while it exists the plan is used up (HTTP 429), whatever the GSTIN.
 *
 * Each answer takes 300 ms, as a slow provider would, so a file's parties stay pending long enough to see.
 */
import { existsSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

export const QUOTA_FLAG = path.join(tmpdir(), "pmis-e2e-gst-quota");
const HOST = "gst-insights-api.p.rapidapi.com";
const real = globalThis.fetch;

globalThis.fetch = async (input, init) => {
  const url = String(input?.url ?? input);
  if (!url.includes(HOST)) return real(input, init);
  await new Promise((r) => setTimeout(r, 300));
  if (existsSync(QUOTA_FLAG)) return new Response(JSON.stringify({ message: "You have exceeded the MONTHLY quota for requests on your current plan." }), { status: 429, headers: { "content-type": "application/json" } });
  const gstin = decodeURIComponent(url.split("/").pop() ?? "");
  const json = (body) => new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
  if (!gstin.startsWith("11")) return json({ success: false, message: "Invalid GST number! or No GST Details found" });
  return json({
    success: true,
    data: [{ legalName: `E2E LEGAL ${gstin}`, tradeName: null, status: gstin.startsWith("11AAPFC") ? "Cancelled" : "Active", principalAddress: { address: { street: "1 Test Road", stateCode: "Sikkim" } } }],
  });
};
