import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

const VERSION = "v1";
const ALGORITHM = "aes-256-gcm";
/** The fixed key `npm run dev` and the tests use (env.ts, vitest.config.mts, playwright.config.ts); refused in production. */
const DEVELOPMENT_KEY = "cG1pcy1kZXYtam9icy1rZXktbm90LWZvci1wcm9kISE=";

/**
 * JOBS_ENCRYPTION_KEY: 32 random bytes in base64 (`openssl rand -base64 32`), the key that seals secrets carried in
 * job payloads (ADR 0020). Required everywhere: `npm run dev`, the API tests and the end-to-end tests set a fixed
 * development key, which is refused in production; any other start without a key throws, so the API refuses to start.
 */
export function jobsEncryptionKeyFromEnv(env: NodeJS.ProcessEnv): Buffer {
  const raw = env.JOBS_ENCRYPTION_KEY?.trim();
  if (!raw) throw new Error("JOBS_ENCRYPTION_KEY must be set: 32 random bytes in base64, for example from `openssl rand -base64 32`");
  const key = Buffer.from(raw, "base64");
  if (key.length !== 32 || key.toString("base64") !== raw) {
    throw new Error("JOBS_ENCRYPTION_KEY must be 32 bytes in base64, for example from `openssl rand -base64 32`");
  }
  if (raw === DEVELOPMENT_KEY && env.NODE_ENV === "production") throw new Error("JOBS_ENCRYPTION_KEY is the development key, which is refused in production");
  return key;
}

/**
 * Seals a secret a job must carry, such as a one-time code, so the payload stored in `pgboss.job` holds only
 * ciphertext (ADR 0020). AES-256-GCM with a fresh nonce per value, bound to `boundTo` (the id of what the job is
 * about), so a sealed value that is changed, or copied into another job, does not open.
 */
export class JobSecrets {
  constructor(private readonly key: Buffer) {}

  /** `v1.<nonce>.<tag>.<ciphertext>`, each part base64url. */
  seal(plain: string, boundTo: string): string {
    const iv = randomBytes(12);
    const cipher = createCipheriv(ALGORITHM, this.key, iv);
    cipher.setAAD(Buffer.from(boundTo));
    const body = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
    return [VERSION, iv, cipher.getAuthTag(), body].map((p) => (typeof p === "string" ? p : p.toString("base64url"))).join(".");
  }

  /** The sealed value; throws if it was changed, sealed for something else or with another key. */
  open(sealed: string, boundTo: string): string {
    const [version, iv, tag, body, ...rest] = sealed.split(".");
    try {
      if (version !== VERSION || !iv || !tag || body === undefined || rest.length > 0) throw new Error("not a sealed value");
      const decipher = createDecipheriv(ALGORITHM, this.key, Buffer.from(iv, "base64url"), { authTagLength: 16 });
      decipher.setAAD(Buffer.from(boundTo));
      decipher.setAuthTag(Buffer.from(tag, "base64url"));
      return Buffer.concat([decipher.update(Buffer.from(body, "base64url")), decipher.final()]).toString("utf8");
    } catch (e) {
      throw new Error("The sealed job value could not be opened (changed, meant for another job, or sealed with another JOBS_ENCRYPTION_KEY)", { cause: e });
    }
  }
}
