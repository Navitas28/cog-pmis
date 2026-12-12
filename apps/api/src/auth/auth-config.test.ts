import { describe, expect, it } from "vitest";
import { trustProxyHops } from "../env";
import { authConfigFromEnv } from "./auth-config";
import { sessionSecretFromEnv } from "./session";
import { Msg91SmsSender } from "./sms/msg91";
import { DevSmsSender, smsSenderFor, UnconfiguredSmsSender } from "./sms/sms-sender";

const MSG91 = { MSG91_AUTH_KEY: "key-123", MSG91_TEMPLATE_ID: "tpl-456", MSG91_SENDER_ID: "COGNTO" };
const SECRET = { SESSION_SECRET: "a-real-secret-of-at-least-32-characters" };
const sender = (env: NodeJS.ProcessEnv) => smsSenderFor(authConfigFromEnv(env));

describe("SMS provider choice", () => {
  it("is an explicit choice: MSG91, development or none", () => {
    expect(sender({ ...SECRET, ...MSG91, SMS_PROVIDER: "msg91", NODE_ENV: "production" })).toBeInstanceOf(Msg91SmsSender);
    expect(sender({ SMS_PROVIDER: "development", NODE_ENV: "development" })).toBeInstanceOf(DevSmsSender);
    expect(sender({ ...SECRET, SMS_PROVIDER: "none" })).toBeInstanceOf(UnconfiguredSmsSender);
  });

  it("never shows codes without an explicit choice, whatever NODE_ENV says", async () => {
    for (const NODE_ENV of [undefined, "", "development", "test", "staging", "production"]) {
      const s = sender({ ...SECRET, NODE_ENV, MSG91_AUTH_KEY: "" });
      expect(s).toBeInstanceOf(UnconfiguredSmsSender);
      expect(s.showsCode).toBe(false);
      expect(s.canSend).toBe(false);
      await expect(s.sendOtp("+919845012345", "123456")).rejects.toThrow("No SMS provider is configured");
    }
  });

  it("refuses to start on an invalid combination", () => {
    expect(() => authConfigFromEnv({ ...SECRET, SMS_PROVIDER: "twilio" })).toThrow('SMS_PROVIDER must be one of msg91, development, none, not "twilio"');
    expect(() => authConfigFromEnv({ ...SECRET, SMS_PROVIDER: "msg91" })).toThrow("SMS_PROVIDER=msg91 needs MSG91_AUTH_KEY");
    expect(() => authConfigFromEnv({ ...SECRET, SMS_PROVIDER: "msg91", MSG91_AUTH_KEY: "key" })).toThrow("set MSG91_TEMPLATE_ID and MSG91_SENDER_ID as well");
    expect(() => authConfigFromEnv({ ...SECRET, ...MSG91 })).toThrow("MSG91_* variables are set but SMS_PROVIDER is not");
    expect(() => authConfigFromEnv({ ...SECRET, SMS_PROVIDER: "development", NODE_ENV: "production" })).toThrow("refused when NODE_ENV=production");
    expect(() => authConfigFromEnv({ ...SECRET, DEMO_LOGIN_CODES: "yes" })).toThrow('DEMO_LOGIN_CODES must be true or false, not "yes"');
  });

  it("shows demo codes only when DEMO_LOGIN_CODES=true", () => {
    expect(authConfigFromEnv({ ...SECRET }).demoLoginCodes).toBe(false);
    expect(authConfigFromEnv({ ...SECRET, DEMO_LOGIN_CODES: "false" }).demoLoginCodes).toBe(false);
    expect(authConfigFromEnv({ ...SECRET, DEMO_LOGIN_CODES: "true" }).demoLoginCodes).toBe(true);
  });
});

describe("session secret", () => {
  it("has a development fallback only in explicit development mode", () => {
    expect(sessionSecretFromEnv({ SMS_PROVIDER: "development" })).toMatch(/^dev-only/);
    expect(sessionSecretFromEnv({ SMS_PROVIDER: "development", NODE_ENV: "test" })).toMatch(/^dev-only/);
    for (const env of [{}, { NODE_ENV: "development" }, { SMS_PROVIDER: "none" }, { SMS_PROVIDER: "development", NODE_ENV: "production" }]) {
      expect(() => sessionSecretFromEnv(env)).toThrow("SESSION_SECRET must be set to at least 32 characters");
    }
    // The API refuses to start without one.
    expect(() => authConfigFromEnv({})).toThrow("SESSION_SECRET must be set");
    expect(() => authConfigFromEnv({ ...MSG91, SMS_PROVIDER: "msg91" })).toThrow("SESSION_SECRET must be set");
  });

  it("refuses a short secret everywhere, and uses a set one", () => {
    expect(() => sessionSecretFromEnv({ SMS_PROVIDER: "development", SESSION_SECRET: "short" })).toThrow("at least 32 characters");
    expect(sessionSecretFromEnv({ ...SECRET, SMS_PROVIDER: "development" })).toBe(SECRET.SESSION_SECRET);
  });
});

describe("TRUST_PROXY", () => {
  it("accepts only a whole number of proxies", () => {
    expect(trustProxyHops(undefined)).toBeUndefined();
    expect(trustProxyHops("")).toBeUndefined();
    expect(trustProxyHops("0")).toBe(0);
    expect(trustProxyHops("1")).toBe(1);
    expect(trustProxyHops(" 2 ")).toBe(2);
  });

  it("refuses anything that would trust addresses the client writes itself", () => {
    for (const bad of ["true", "false", "yes", "-1", "1.5", "1e2", "loopback", "10.0.0.0/8", "1,2", "999"]) {
      expect(() => trustProxyHops(bad)).toThrow(`TRUST_PROXY must be the number of proxies in front of the API (0, 1, 2 ...), not "${bad}"`);
    }
  });
});
