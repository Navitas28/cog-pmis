/**
 * Secrets for the help-video tools, from the environment, else from the repo-root `.env`: this checkout's, then the
 * main checkout's (a git worktree has no `.env` of its own). Only the named line is read; values are never printed.
 */
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";

const ROOT = path.join(__dirname, "../..");

function envFiles() {
  const common = spawnSync("git", ["rev-parse", "--path-format=absolute", "--git-common-dir"], { cwd: ROOT, encoding: "utf8" }).stdout?.trim();
  return [path.join(ROOT, ".env"), common ? path.join(path.dirname(common), ".env") : ""].filter((f) => f && existsSync(f));
}

/** The value of `name`, or undefined when neither the environment nor a `.env` sets it. */
export function secret(name: string): string | undefined {
  const fromEnv = process.env[name];
  if (fromEnv) return fromEnv;
  for (const file of envFiles()) {
    const line = readFileSync(file, "utf8")
      .split("\n")
      .find((l) => l.startsWith(`${name}=`));
    const value = line
      ?.slice(name.length + 1)
      .trim()
      .replace(/^["']|["']$/g, "");
    if (value) return value;
  }
  return undefined;
}
