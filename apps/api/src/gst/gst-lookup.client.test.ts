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

  it("refuses without a key and without calling out", async () => {
    const spy = reply(200, {});
    const client = new GstLookupClient({ ...config, apiKey: null });
    expect(client.configured).toBe(false);
    await expect(client.lookup("27AAPFU0939F1ZV")).rejects.toThrow("not set up");
    expect(spy).not.toHaveBeenCalled();
  });

  it("says what went wrong, and whether trying again can help", async () => {
    const client = new GstLookupClient(config);
    reply(403, { message: "You are not subscribed to this API." });
    await expect(client.lookup("27AAPFU0939F1ZV")).rejects.toMatchObject({ retryable: false, message: "The GST lookup refused the key. You are not subscribed to this API." });
    reply(429, {});
    await expect(client.lookup("27AAPFU0939F1ZV")).rejects.toMatchObject({ retryable: true });
    reply(200, { success: false, message: "GSTIN not found" });
    await expect(client.lookup("27AAPFU0939F1ZV")).rejects.toMatchObject({ retryable: false, message: "GSTIN not found" });
    reply(200, { success: true, data: { unknown: 1 } });
    await expect(client.lookup("27AAPFU0939F1ZV")).rejects.toBeInstanceOf(GstLookupError);
    vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("boom"));
    await expect(client.lookup("27AAPFU0939F1ZV")).rejects.toMatchObject({ retryable: true });
  });
});
