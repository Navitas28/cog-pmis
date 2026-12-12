import { formatPhone, normalizePhone } from "@pmis/shared";
import { describe, expect, it, vi } from "vitest";
import { Msg91SmsSender, msg91Config } from "./msg91";
import { DevSmsSender, smsSenderFromEnv, UnconfiguredSmsSender } from "./sms-sender";

const MSG91 = { MSG91_AUTH_KEY: "key-123", MSG91_TEMPLATE_ID: "tpl-456", MSG91_SENDER_ID: "COGNTO" };

describe("phone numbers", () => {
  it("reads Indian mobile numbers with or without the country code", () => {
    for (const typed of ["9845012345", "98450 12345", "098450-12345", "919845012345", "+91 98450 12345", "+91 (98450) 12345"]) {
      expect(normalizePhone(typed)).toBe("+919845012345");
    }
  });

  it("keeps other countries given with a plus", () => {
    expect(normalizePhone("+44 7700 900123")).toBe("+447700900123");
  });

  it("refuses what is not a mobile number", () => {
    for (const typed of ["", "12345", "5845012345", "+0123456789", "98450 1234x", "+1234567", "+1234567890123456"]) expect(normalizePhone(typed)).toBeNull();
  });

  it("formats Indian numbers in two groups of five", () => {
    expect(formatPhone("+919845012345")).toBe("+91 98450 12345");
    expect(formatPhone("+447700900123")).toBe("+447700900123");
  });
});

describe("SMS adapter choice", () => {
  it("uses MSG91 only when its variables are set", () => {
    expect(smsSenderFromEnv({ ...MSG91, NODE_ENV: "production" })).toBeInstanceOf(Msg91SmsSender);
    expect(smsSenderFromEnv({ NODE_ENV: "development" })).toBeInstanceOf(DevSmsSender);
    expect(smsSenderFromEnv({ NODE_ENV: "test", MSG91_AUTH_KEY: "" })).toBeInstanceOf(DevSmsSender);
  });

  it("never shows codes in production without a provider", async () => {
    const sender = smsSenderFromEnv({ NODE_ENV: "production" });
    expect(sender).toBeInstanceOf(UnconfiguredSmsSender);
    expect(sender.showsCode).toBe(false);
    await expect(sender.sendOtp("+919845012345", "123456")).rejects.toThrow("Sign-in by phone is not set up yet");
  });

  it("refuses a partial MSG91 configuration", () => {
    expect(() => msg91Config({ MSG91_AUTH_KEY: "key" })).toThrow("set MSG91_TEMPLATE_ID and MSG91_SENDER_ID as well");
  });
});

describe("MSG91 adapter", () => {
  const reply = (status: number, body: unknown) => Promise.resolve(new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } }));

  it("posts the code to the Flow API with the template, sender and number without the plus", async () => {
    const fetchFn = vi.fn((..._args: Parameters<typeof fetch>) => reply(200, { type: "success", message: "3763646c3058373530393831" }));
    await new Msg91SmsSender(msg91Config(MSG91)!, fetchFn).sendOtp("+919845012345", "042917");
    expect(fetchFn).toHaveBeenCalledOnce();
    const [url, init] = fetchFn.mock.calls[0]!;
    expect(url).toBe("https://control.msg91.com/api/v5/flow");
    expect(init?.method).toBe("POST");
    expect(init?.headers).toMatchObject({ authkey: "key-123", "content-type": "application/json" });
    expect(JSON.parse(String(init?.body))).toEqual({
      template_id: "tpl-456",
      sender: "COGNTO",
      short_url: "0",
      recipients: [{ mobiles: "919845012345", otp: "042917" }],
    });
  });

  it("names the template variable from MSG91_OTP_VARIABLE", async () => {
    const fetchFn = vi.fn((..._args: Parameters<typeof fetch>) => reply(200, { type: "success" }));
    await new Msg91SmsSender(msg91Config({ ...MSG91, MSG91_OTP_VARIABLE: "OTP" })!, fetchFn).sendOtp("+919845012345", "042917");
    expect(JSON.parse(String(fetchFn.mock.calls[0]![1]?.body)).recipients).toEqual([{ mobiles: "919845012345", OTP: "042917" }]);
  });

  it("throws when MSG91 refuses the message", async () => {
    const sender = (status: number, body: unknown) => new Msg91SmsSender(msg91Config(MSG91)!, () => reply(status, body));
    await expect(sender(200, { type: "error", message: "Template ID missing" }).sendOtp("+919845012345", "1")).rejects.toThrow("Template ID missing");
    await expect(sender(401, { type: "error", message: "Authentication failure" }).sendOtp("+919845012345", "1")).rejects.toThrow("Authentication failure");
    await expect(sender(502, "bad gateway").sendOtp("+919845012345", "1")).rejects.toThrow("HTTP 502");
  });
});
