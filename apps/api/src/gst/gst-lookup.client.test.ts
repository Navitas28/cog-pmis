import { afterEach, describe, expect, it, vi } from "vitest";
import { GstLookupClient, GstLookupError } from "./gst-lookup.client";

const config = { apiKey: "k", host: "gst.example.test", timeoutMs: 1000 };
const reply = (status: number, body: unknown) => vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(JSON.stringify(body), { status }));

afterEach(() => vi.restoreAllMocks());

describe("GstLookupClient", () => {
  it("asks the provider with the key and keeps the answer", async () => {
    const spy = reply(200, { success: true, data: { legalName: "Acme", status: "Active" }, generatedTimeStamp: "now" });
    const client = new GstLookupClient(config);
    expect((await client.lookup("27AAPFU0939F1ZV")).legalName).toBe("Acme");
    await client.lookup("27AAPFU0939F1ZV");
    expect(spy).toHaveBeenCalledTimes(1);
    const [url, init] = spy.mock.calls[0]!;
    expect(url).toBe("https://gst.example.test/getGSTDetailsUsingGST/27AAPFU0939F1ZV");
    expect((init!.headers as Record<string, string>)["x-rapidapi-key"]).toBe("k");
  });

  it("asks once for a GSTIN the provider does not know, and again for failures that say nothing about it", async () => {
    const spy = reply(200, { success: false, message: "Invalid GST number! or No GST Details found " });
    const client = new GstLookupClient(config);
    await expect(client.lookup("27AAPFU0939F1ZV")).rejects.toMatchObject({ reason: "about_gstin" });
    await expect(client.lookup("27AAPFU0939F1ZV")).rejects.toMatchObject({ reason: "about_gstin" });
    expect(spy).toHaveBeenCalledTimes(1);
    spy.mockClear();
    reply(429, {});
    await expect(client.lookup("29AAACA0001A1Z5")).rejects.toMatchObject({ reason: "quota" });
    await expect(client.lookup("29AAACA0001A1Z5")).rejects.toMatchObject({ reason: expect.not.stringMatching(/about_gstin/) });
    expect(spy).toHaveBeenCalledTimes(2);
  });

  it("refuses without a key and without calling out", async () => {
    const spy = reply(200, {});
    const client = new GstLookupClient({ ...config, apiKey: null });
    expect(client.configured).toBe(false);
    await expect(client.lookup("27AAPFU0939F1ZV")).rejects.toThrow("not set up");
    expect(spy).not.toHaveBeenCalled();
  });

  it("says what went wrong, and whether trying again can help", async () => {
    // One GSTIN for each case: the provider's "no such registration" is kept for an hour.
    const client = new GstLookupClient(config);
    reply(403, { message: "You are not subscribed to this API." });
    await expect(client.lookup("27AAPFU0939F1Z1")).rejects.toMatchObject({ reason: "refused_key", message: "The GST lookup refused the key. You are not subscribed to this API." });
    reply(429, {});
    await expect(client.lookup("27AAPFU0939F1Z2")).rejects.toMatchObject({ reason: "quota" });
    // A wrong path or host is not a fact about the GSTIN.
    reply(404, {});
    await expect(client.lookup("27AAPFU0939F1Z3")).rejects.toMatchObject({ reason: "other" });
    reply(200, { success: false, message: "Invalid GST number! or No GST Details found " });
    await expect(client.lookup("27AAPFU0939F1Z4")).rejects.toMatchObject({ reason: "about_gstin", message: "Invalid GST number! or No GST Details found" });
    // A fault that happens to say "not found" is still the provider's trouble.
    reply(200, { success: false, message: "API key not found" });
    await expect(client.lookup("27AAPFU0939F1Z8")).rejects.toMatchObject({ reason: "other" });
    // Any other "success: false" is the provider's own trouble, not a fact about the GSTIN, and is asked again.
    const odd = reply(200, { success: false, message: "Gateway busy" });
    odd.mockClear();
    await expect(client.lookup("27AAPFU0939F1Z6")).rejects.toMatchObject({ reason: "other", message: "The GST lookup failed: Gateway busy" });
    // A used-up plan is told apart, so callers stop asking and try again later; it is no fact about the GSTIN either.
    const trouble = reply(200, { success: false, message: "Monthly quota exceeded" });
    trouble.mockClear();
    await expect(client.lookup("27AAPFU0939F1Z7")).rejects.toMatchObject({ reason: "quota" });
    await expect(client.lookup("27AAPFU0939F1Z7")).rejects.toBeInstanceOf(GstLookupError);
    expect(trouble).toHaveBeenCalledTimes(2);
    reply(200, { success: true, data: { unknown: 1 } });
    await expect(client.lookup("27AAPFU0939F1Z5")).rejects.toBeInstanceOf(GstLookupError);
    vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("boom"));
    await expect(client.lookup("27AAPFU0939F1Z6")).rejects.toMatchObject({ reason: "other" });
  });

});
