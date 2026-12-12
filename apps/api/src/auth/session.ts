import { jwtVerify, SignJWT } from "jose";
import type { RequestContext } from "../common/request-context";

export const SESSION_COOKIE = "pmis_session";
const SESSION_HOURS = 12;

/** The server secret: signs sessions and keys the one-time code hashes (ADR 0016). */
export function sessionSecret() {
  const s = process.env.SESSION_SECRET ?? (process.env.NODE_ENV === "production" ? "" : "dev-only-secret-change-me-0123456789");
  if (s.length < 32) throw new Error("SESSION_SECRET must be set to at least 32 characters");
  return s;
}

function secret() {
  return new TextEncoder().encode(sessionSecret());
}

export async function signSession(ctx: Omit<RequestContext, "source">): Promise<string> {
  return new SignJWT({ tid: ctx.tenantId, mid: ctx.membershipId, role: ctx.role })
    .setProtectedHeader({ alg: "HS256" })
    .setSubject(ctx.identityId ?? "")
    .setIssuedAt()
    .setExpirationTime(`${SESSION_HOURS}h`)
    .sign(secret());
}

export async function verifySession(token: string): Promise<RequestContext | null> {
  try {
    const { payload } = await jwtVerify(token, secret());
    return {
      tenantId: String(payload.tid),
      identityId: payload.sub ?? null,
      membershipId: payload.mid ? String(payload.mid) : null,
      role: payload.role as RequestContext["role"],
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
