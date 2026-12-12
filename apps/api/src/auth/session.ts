import { jwtVerify, SignJWT } from "jose";
import type { Caller } from "../common/request-context";

export const SESSION_COOKIE = "pmis_session";
const SESSION_HOURS = 12;

const DEV_SESSION_SECRET = "dev-only-secret-change-me-0123456789";

/**
 * The server secret: signs sessions and keys the one-time code hashes (ADR 0016).
 * SESSION_SECRET, at least 32 characters. A fixed development secret stands in only in explicit development mode,
 * SMS_PROVIDER=development outside production, where codes are shown on screen anyway; anywhere else a missing or
 * short secret throws, and the API refuses to start (authConfigFromEnv).
 */
export function sessionSecretFromEnv(env: NodeJS.ProcessEnv): string {
  const devMode = env.SMS_PROVIDER?.trim() === "development" && env.NODE_ENV !== "production";
  const s = env.SESSION_SECRET || (devMode ? DEV_SESSION_SECRET : "");
  if (s.length < 32) throw new Error("SESSION_SECRET must be set to at least 32 characters");
  return s;
}

export function sessionSecret() {
  return sessionSecretFromEnv(process.env);
}

function secret() {
  return new TextEncoder().encode(sessionSecret());
}

export async function signSession(ctx: Omit<Caller, "source">): Promise<string> {
  return new SignJWT({ tid: ctx.tenantId, mid: ctx.membershipId, role: ctx.role })
    .setProtectedHeader({ alg: "HS256" })
    .setSubject(ctx.identityId ?? "")
    .setIssuedAt()
    .setExpirationTime(`${SESSION_HOURS}h`)
    .sign(secret());
}

export async function verifySession(token: string): Promise<Caller | null> {
  try {
    const { payload } = await jwtVerify(token, secret());
    return {
      tenantId: String(payload.tid),
      identityId: payload.sub ?? null,
      membershipId: payload.mid ? String(payload.mid) : null,
      role: String(payload.role),
      source: "ui",
    };
  } catch {
    return null;
  }
}

export const cookieOptions = {
  httpOnly: true,
  sameSite: "lax" as const,
  secure: process.env.NODE_ENV === "production",
  path: "/",
  maxAge: SESSION_HOURS * 3600 * 1000,
};
