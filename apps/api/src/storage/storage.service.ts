import { CopyObjectCommand, DeleteObjectsCommand, GetObjectCommand, HeadObjectCommand, ListObjectsV2Command, NotFound, NoSuchKey, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { Global, Injectable, Module, NotFoundException } from "@nestjs/common";
import { loadEnv } from "../env";

/** How long a signed upload or download link stays valid. */
export const UPLOAD_URL_TTL_S = 15 * 60;
export const DOWNLOAD_URL_TTL_S = 10 * 60;

export interface StorageConfig {
  /** S3 API endpoint the API server talks to. Empty for AWS S3 itself. */
  endpoint?: string;
  /** Endpoint written into signed links for browsers, when it differs from `endpoint` (for example inside Docker). */
  publicEndpoint?: string;
  region: string;
  bucket: string;
  accessKeyId: string;
  secretAccessKey: string;
  forcePathStyle: boolean;
}

/**
 * Storage settings from the environment (ADR 0008). Without S3_* variables the API uses the local
 * S3-compatible server from docker compose, so development needs no account.
 */
export function storageConfig(): StorageConfig {
  loadEnv();
  const e = process.env;
  const endpoint = e.S3_ENDPOINT ?? (e.S3_BUCKET ? undefined : "http://localhost:9010");
  return {
    endpoint,
    publicEndpoint: e.S3_PUBLIC_ENDPOINT || undefined,
    region: e.S3_REGION ?? "us-east-1",
    bucket: e.S3_BUCKET ?? "pmis-files",
    accessKeyId: e.S3_ACCESS_KEY_ID ?? "pmis-dev-access",
    secretAccessKey: e.S3_SECRET_ACCESS_KEY ?? "pmis-dev-secret-not-for-production",
    forcePathStyle: e.S3_FORCE_PATH_STYLE ? e.S3_FORCE_PATH_STYLE === "true" : Boolean(endpoint),
  };
}

/** An S3 client for the given settings, talking to `endpoint`. Also used by the end-to-end stack to empty its bucket. */
export function client(c: StorageConfig, endpoint: string | undefined) {
  return new S3Client({
    endpoint,
    region: c.region,
    forcePathStyle: c.forcePathStyle,
    credentials: { accessKeyId: c.accessKeyId, secretAccessKey: c.secretAccessKey },
    // Checksums only where S3 requires them: signed browser uploads cannot add SDK checksum headers,
    // and several S3-compatible providers reject them.
    requestChecksumCalculation: "WHEN_REQUIRED",
    responseChecksumValidation: "WHEN_REQUIRED",
  });
}

const isMissing = (e: unknown) => e instanceof NoSuchKey || e instanceof NotFound || (e as { name?: string })?.name === "NotFound";

/**
 * Object storage on any S3-compatible service (AWS S3, Cloudflare R2, Supabase Storage, SeaweedFS locally).
 * Keys are built by callers from server-generated ids, never from user input.
 * Browsers upload and download directly with short-lived signed links, so file bytes do not pass through the API.
 */
@Injectable()
export class StorageService {
  readonly config = storageConfig();
  private readonly s3 = client(this.config, this.config.endpoint);
  private readonly signer = client(this.config, this.config.publicEndpoint ?? this.config.endpoint);

  async put(key: string, body: Buffer, contentType: string, cacheControl = "private, max-age=31536000, immutable") {
    await this.s3.send(new PutObjectCommand({ Bucket: this.config.bucket, Key: key, Body: body, ContentType: contentType, CacheControl: cacheControl }));
  }

  /** The object's bytes; with `firstBytes`, only that many from the start (to check a file's type without reading it all). */
  async get(key: string, firstBytes?: number): Promise<Buffer> {
    try {
      const range = firstBytes ? `bytes=0-${firstBytes - 1}` : undefined;
      const r = await this.s3.send(new GetObjectCommand({ Bucket: this.config.bucket, Key: key, Range: range }));
      return Buffer.from(await r.Body!.transformToByteArray());
    } catch (e) {
      if (isMissing(e)) throw new NotFoundException("File not found");
      throw e;
    }
  }

  /** Copies an object inside the bucket; the storage service does the copying, the bytes never pass through the API. */
  async copy(from: string, to: string) {
    const source = `${this.config.bucket}/${from}`.split("/").map(encodeURIComponent).join("/");
    await this.s3.send(new CopyObjectCommand({ Bucket: this.config.bucket, Key: to, CopySource: source }));
  }

  /** Size and type of a stored object, or null when it does not exist. */
  async head(key: string): Promise<{ size: number; contentType: string | null } | null> {
    try {
      const r = await this.s3.send(new HeadObjectCommand({ Bucket: this.config.bucket, Key: key }));
      return { size: r.ContentLength ?? 0, contentType: r.ContentType ?? null };
    } catch (e) {
      if (isMissing(e)) return null;
      throw e;
    }
  }

  /** A signed PUT link. The exact byte size is part of the signature, so a larger file is refused by storage. */
  uploadUrl(key: string, size: number, contentType: string) {
    return getSignedUrl(this.signer, new PutObjectCommand({ Bucket: this.config.bucket, Key: key, ContentLength: size, ContentType: contentType }), {
      expiresIn: UPLOAD_URL_TTL_S,
    });
  }

  /** A signed GET link that serves the object with the given type and file name. */
  downloadUrl(key: string, opts: { contentType: string; fileName: string; attachment?: boolean }) {
    const name = opts.fileName.replace(/["\\\r\n]/g, "_");
    const disposition = `${opts.attachment ? "attachment" : "inline"}; filename="${name.replace(/[^\x20-\x7e]/g, "_")}"; filename*=UTF-8''${encodeURIComponent(name)}`;
    return getSignedUrl(this.signer, new GetObjectCommand({ Bucket: this.config.bucket, Key: key, ResponseContentType: opts.contentType, ResponseContentDisposition: disposition }), {
      expiresIn: DOWNLOAD_URL_TTL_S,
    });
  }

  async delete(keys: string[]) {
    for (let i = 0; i < keys.length; i += 1000) {
      const batch = keys.slice(i, i + 1000);
      if (!batch.length) continue;
      // A batch delete answers 200 even when objects fail; failures are listed in the body.
      const r = await this.s3.send(new DeleteObjectsCommand({ Bucket: this.config.bucket, Delete: { Objects: batch.map((Key) => ({ Key })), Quiet: true } }));
      if (r.Errors?.length) {
        const e = r.Errors[0]!;
        throw new Error(`Storage refused to delete ${r.Errors.length} object(s), first ${e.Key}: ${e.Code} ${e.Message}`);
      }
    }
  }

  /** The immediate sub-folders under a prefix, as full prefixes ending with "/". The prefix must end with "/". */
  async listFolders(prefix: string): Promise<string[]> {
    if (!prefix.endsWith("/") || prefix.length < 3) throw new Error(`Refusing to list prefix "${prefix}"`);
    const out: string[] = [];
    let token: string | undefined;
    do {
      const page = await this.s3.send(new ListObjectsV2Command({ Bucket: this.config.bucket, Prefix: prefix, Delimiter: "/", ContinuationToken: token }));
      for (const p of page.CommonPrefixes ?? []) if (p.Prefix) out.push(p.Prefix);
      token = page.IsTruncated ? page.NextContinuationToken : undefined;
    } while (token);
    return out;
  }

  /** Deletes every object under a prefix. The prefix must end with "/" so a sibling folder is never matched. */
  async deletePrefix(prefix: string) {
    if (!prefix.endsWith("/") || prefix.length < 3) throw new Error(`Refusing to delete prefix "${prefix}"`);
    let token: string | undefined;
    let removed = 0;
    do {
      const page = await this.s3.send(new ListObjectsV2Command({ Bucket: this.config.bucket, Prefix: prefix, ContinuationToken: token }));
      const keys = (page.Contents ?? []).map((c) => c.Key!).filter(Boolean);
      await this.delete(keys);
      removed += keys.length;
      token = page.IsTruncated ? page.NextContinuationToken : undefined;
    } while (token);
    return removed;
  }
}

@Global()
@Module({ providers: [StorageService], exports: [StorageService] })
export class StorageModule {}
