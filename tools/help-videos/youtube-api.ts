/**
 * A small client for the YouTube Data API v3 with plain fetch, for the help-video publisher (publish.ts).
 *
 * Auth is the refresh token of the channel's Google account (youtube-login.ts writes it): YOUTUBE_CLIENT_ID,
 * YOUTUBE_CLIENT_SECRET and YOUTUBE_REFRESH_TOKEN from the environment, else from the repo-root `.env`. Tokens and
 * secrets are never printed, logged or written.
 *
 * Every call counts its quota units (https://developers.google.com/youtube/v3/determine_quota_cost). A quota error
 * throws QuotaExhausted at once and is never retried: the day's quota is gone until midnight Pacific time.
 */
import { closeSync, openSync, readSync, statSync } from "node:fs";
import { secret } from "./env";

const API = "https://www.googleapis.com/youtube/v3";
const UPLOAD = "https://www.googleapis.com/upload/youtube/v3";

/** Units each call costs. */
export const UNITS = {
  "videos.insert": 1600,
  "videos.list": 1,
  "videos.update": 50,
  "captions.insert": 400,
  "thumbnails.set": 50,
  "playlists.list": 1,
  "playlists.insert": 50,
  "playlistItems.list": 1,
  "playlistItems.insert": 50,
  "playlistItems.delete": 50,
  "channels.list": 1,
} as const;
export type Operation = keyof typeof UNITS;

/** The default daily quota of a Google Cloud project; no audit or increase is asked for. */
export const DAILY_UNITS = 10_000;

/** Reasons YouTube gives when the day's quota, or the channel's daily uploads, are used up. */
const QUOTA_REASONS = new Set(["quotaExceeded", "dailyLimitExceeded", "uploadLimitExceeded", "rateLimitExceeded", "userRateLimitExceeded"]);

/** The day's quota is used up: stop, and carry on tomorrow. */
export class QuotaExhausted extends Error {
  constructor(readonly reason: string) {
    super(`YouTube quota used up for today (${reason}); the rest carries on after midnight Pacific time`);
  }
}

export class YoutubeError extends Error {
  constructor(
    readonly operation: string,
    readonly status: number,
    readonly reason: string,
    message: string,
  ) {
    super(`${operation} failed: ${status} ${reason}: ${message}`);
  }
}

interface ErrorBody {
  error?: { code?: number; message?: string; errors?: { reason?: string }[]; status?: string } | string;
  error_description?: string;
}

async function failure(operation: string, res: Response): Promise<Error> {
  const text = await res.text();
  let body: ErrorBody = {};
  try {
    body = JSON.parse(text) as ErrorBody;
  } catch {
    // Not JSON: an HTML error page or an empty body.
  }
  const err = typeof body.error === "object" ? body.error : undefined;
  const reason = err?.errors?.[0]?.reason ?? (typeof body.error === "string" ? body.error : (err?.status ?? "unknown"));
  if (QUOTA_REASONS.has(reason)) return new QuotaExhausted(reason);
  return new YoutubeError(operation, res.status, reason, err?.message ?? body.error_description ?? text.slice(0, 200));
}

export interface Credentials {
  clientId: string;
  clientSecret: string;
  refreshToken: string;
}

export function credentials(): Credentials {
  const clientId = secret("YOUTUBE_CLIENT_ID");
  const clientSecret = secret("YOUTUBE_CLIENT_SECRET");
  const refreshToken = secret("YOUTUBE_REFRESH_TOKEN");
  const missing = [!clientId && "YOUTUBE_CLIENT_ID", !clientSecret && "YOUTUBE_CLIENT_SECRET", !refreshToken && "YOUTUBE_REFRESH_TOKEN"].filter(Boolean);
  if (missing.length) throw new Error(`${missing.join(", ")} not set in the environment or the repo-root .env (npx tsx tools/help-videos/youtube-login.ts)`);
  return { clientId: clientId!, clientSecret: clientSecret!, refreshToken: refreshToken! };
}

type Query = Record<string, string | number | boolean | undefined>;
const qs = (q: Query) =>
  new URLSearchParams(Object.entries(q).flatMap(([k, v]) => (v === undefined ? [] : [[k, String(v)]]))).toString();

/** Uploads go in pieces of 8 MiB (a multiple of 256 KiB, as resumable uploads need), so a broken one resumes. */
const CHUNK = 8 * 1024 * 1024;

export class YouTube {
  private token: { value: string; until: number } | null = null;
  /** Units spent by this client, per operation. */
  readonly spent: { operation: Operation; units: number; at: string }[] = [];

  constructor(private readonly creds: Credentials) {}

  get units() {
    return this.spent.reduce((n, s) => n + s.units, 0);
  }

  private count(operation: Operation) {
    this.spent.push({ operation, units: UNITS[operation], at: new Date().toISOString() });
  }

  private async accessToken(): Promise<string> {
    if (this.token && Date.now() < this.token.until) return this.token.value;
    const res = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ client_id: this.creds.clientId, client_secret: this.creds.clientSecret, refresh_token: this.creds.refreshToken, grant_type: "refresh_token" }),
    });
    const body = (await res.json()) as { access_token?: string; expires_in?: number; error?: string };
    if (!res.ok || !body.access_token) {
      const hint = body.error === "invalid_grant" ? " The refresh token is expired or revoked: sign in again with tools/help-videos/youtube-login.ts." : "";
      throw new Error(`Google refused the refresh token (${body.error ?? res.status}).${hint}`);
    }
    this.token = { value: body.access_token, until: Date.now() + ((body.expires_in ?? 3600) - 120) * 1000 };
    return this.token.value;
  }

  /**
   * One API call. Server errors (5xx) are tried again twice with a pause; quota errors never are. The units are
   * counted once a call reaches YouTube, whatever its answer, as YouTube counts them.
   */
  async call<T>(operation: Operation, method: string, url: string, init: { query?: Query; json?: unknown; body?: BodyInit; headers?: Record<string, string> } = {}): Promise<T> {
    for (let attempt = 0; ; attempt++) {
      const headers: Record<string, string> = { Authorization: `Bearer ${await this.accessToken()}`, ...init.headers };
      if (init.json !== undefined) headers["Content-Type"] = "application/json; charset=UTF-8";
      const res = await fetch(`${url}${init.query ? `?${qs(init.query)}` : ""}`, { method, headers, body: init.json !== undefined ? JSON.stringify(init.json) : init.body });
      this.count(operation);
      if (res.ok) return (res.status === 204 ? undefined : await res.json()) as T;
      const error = await failure(operation, res);
      if (error instanceof QuotaExhausted || res.status < 500 || attempt >= 2) throw error;
      await new Promise((r) => setTimeout(r, 2000 * (attempt + 1)));
    }
  }

  get<T>(operation: Operation, resource: string, query: Query) {
    return this.call<T>(operation, "GET", `${API}/${resource}`, { query });
  }

  /**
   * Starts a resumable upload of a video (videos.insert) and returns its session address. The address is a secret of
   * sorts (anyone holding it can finish the upload); the caller keeps it only in the gitignored render folder.
   */
  async startUpload(file: string, resource: unknown, query: Query): Promise<string> {
    const size = statSync(file).size;
    const res = await fetch(`${UPLOAD}/videos?${qs({ uploadType: "resumable", ...query })}`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${await this.accessToken()}`,
        "Content-Type": "application/json; charset=UTF-8",
        "X-Upload-Content-Length": String(size),
        "X-Upload-Content-Type": "video/mp4",
      },
      body: JSON.stringify(resource),
    });
    this.count("videos.insert");
    if (!res.ok) throw await failure("videos.insert", res);
    const location = res.headers.get("location");
    if (!location) throw new Error("videos.insert gave no upload address");
    return location;
  }

  /**
   * Sends the file to an upload session from where YouTube has it up to, in pieces, and returns the video resource.
   * Returns null when the session has expired (start a new one).
   */
  async finishUpload(session: string, file: string, onProgress: (sent: number, size: number) => void): Promise<{ id: string } | null> {
    const size = statSync(file).size;
    let offset = await this.uploadOffset(session, size);
    if (offset === null) return null;
    if (typeof offset === "object") return offset;
    const fd = openSync(file, "r");
    try {
      for (let failures = 0; ; ) {
        const length = Math.min(CHUNK, size - offset);
        const chunk = Buffer.alloc(length);
        readSync(fd, chunk, 0, length, offset);
        let res: Response;
        try {
          res = await fetch(session, {
            method: "PUT",
            headers: { Authorization: `Bearer ${await this.accessToken()}`, "Content-Length": String(length), "Content-Range": `bytes ${offset}-${offset + length - 1}/${size}` },
            body: chunk,
          });
        } catch (e) {
          // A dropped connection: ask YouTube how much it has, and go on from there.
          if (++failures > 5) throw e;
          await new Promise((r) => setTimeout(r, 2000 * failures));
          const at = await this.uploadOffset(session, size);
          if (at === null) return null;
          if (typeof at === "object") return at;
          offset = at;
          continue;
        }
        if (res.status === 200 || res.status === 201) {
          onProgress(size, size);
          return (await res.json()) as { id: string };
        }
        if (res.status === 308) {
          offset = rangeEnd(res.headers.get("range"));
          failures = 0;
          onProgress(offset, size);
          continue;
        }
        if (res.status >= 500 && ++failures <= 5) {
          await new Promise((r) => setTimeout(r, 2000 * failures));
          const at = await this.uploadOffset(session, size);
          if (at === null) return null;
          if (typeof at === "object") return at;
          offset = at;
          continue;
        }
        if (res.status === 404 || res.status === 410) return null;
        throw await failure("videos.insert upload", res);
      }
    } finally {
      closeSync(fd);
    }
  }

  /** How many bytes an upload session has: a number to go on from, the video when it is complete, or null when gone. */
  private async uploadOffset(session: string, size: number): Promise<number | { id: string } | null> {
    const res = await fetch(session, { method: "PUT", headers: { Authorization: `Bearer ${await this.accessToken()}`, "Content-Length": "0", "Content-Range": `bytes */${size}` } });
    if (res.status === 200 || res.status === 201) return (await res.json()) as { id: string };
    if (res.status === 308) return rangeEnd(res.headers.get("range"));
    if (res.status === 404 || res.status === 410) return null;
    throw await failure("videos.insert upload", res);
  }

  /** A caption track from a WebVTT file (captions.insert, multipart). */
  async insertCaption(videoId: string, vtt: Buffer, language: string, name: string) {
    const boundary = `caption-${Date.now().toString(36)}`;
    const body = Buffer.concat([
      Buffer.from(`--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify({ snippet: { videoId, language, name, isDraft: false } })}\r\n`),
      Buffer.from(`--${boundary}\r\nContent-Type: application/octet-stream\r\n\r\n`),
      vtt,
      Buffer.from(`\r\n--${boundary}--\r\n`),
    ]);
    return this.call<{ id: string }>("captions.insert", "POST", `${UPLOAD}/captions`, {
      query: { uploadType: "multipart", part: "snippet" },
      headers: { "Content-Type": `multipart/related; boundary=${boundary}` },
      body,
    });
  }

  /** The custom thumbnail (thumbnails.set); the channel must be verified. */
  setThumbnail(videoId: string, png: Buffer) {
    return this.call("thumbnails.set", "POST", `${UPLOAD}/thumbnails/set`, { query: { videoId, uploadType: "media" }, headers: { "Content-Type": "image/png" }, body: new Uint8Array(png) });
  }
}

/** The last byte YouTube has, from a 308 answer's Range header ("bytes=0-1234"), as the offset to send next. */
export function rangeEnd(range: string | null): number {
  const m = /bytes=0-(\d+)/.exec(range ?? "");
  return m ? Number(m[1]) + 1 : 0;
}
