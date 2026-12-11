import { Global, Injectable, Module, NotFoundException } from "@nestjs/common";
import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";

/**
 * File storage behind a small interface. Shortcut 3 in docs/shortcuts.md: files live on local disk
 * (STORAGE_DIR, default <repo>/storage) until S3-compatible object storage is added.
 * Keys are generated here, never taken from user input, so they cannot escape the storage folder.
 */
@Injectable()
export class StorageService {
  private readonly root = path.resolve(process.env.STORAGE_DIR ?? path.join(repoRoot(), "storage"));

  /** Saves bytes under the tenant's folder and returns the storage key. */
  async put(tenantId: string, bytes: Buffer, extension: string): Promise<string> {
    const ext = extension.replace(/[^a-z0-9]/gi, "").slice(0, 8).toLowerCase() || "bin";
    const now = new Date();
    const key = `${tenantId}/${now.getUTCFullYear()}/${String(now.getUTCMonth() + 1).padStart(2, "0")}/${randomUUID()}.${ext}`;
    const file = this.pathOf(key);
    await fs.mkdir(path.dirname(file), { recursive: true });
    await fs.writeFile(file, bytes);
    return key;
  }

  async get(key: string): Promise<Buffer> {
    try {
      return await fs.readFile(this.pathOf(key));
    } catch {
      throw new NotFoundException("File not found");
    }
  }

  private pathOf(key: string) {
    const file = path.resolve(this.root, key);
    if (!file.startsWith(this.root + path.sep)) throw new NotFoundException("File not found");
    return file;
  }
}

/** The repository root: the nearest folder above the working directory that holds package-lock.json. */
function repoRoot(): string {
  for (let dir = process.cwd(); ; dir = path.dirname(dir)) {
    if (existsSync(path.join(dir, "package-lock.json"))) return dir;
    if (path.dirname(dir) === dir) return process.cwd();
  }
}

@Global()
@Module({ providers: [StorageService], exports: [StorageService] })
export class StorageModule {}
