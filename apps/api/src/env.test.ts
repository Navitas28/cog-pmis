import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { findRepoRoot, repoEnvFile } from "./env";

describe("the .env the API loads", () => {
  let tmp: string;
  const write = (file: string, text: string) => {
    fs.mkdirSync(path.dirname(path.join(tmp, file)), { recursive: true });
    fs.writeFileSync(path.join(tmp, file), text);
  };
  const workspaces = JSON.stringify({ name: "pmis", workspaces: ["apps/*", "packages/*"] });

  beforeEach(() => {
    tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "pmis-env-")));
  });
  afterEach(() => fs.rmSync(tmp, { recursive: true, force: true }));

  it("is the repo root's, never one in between", () => {
    write("repo/package.json", workspaces);
    write("repo/.env", "A=root\n");
    write("repo/apps/api/package.json", JSON.stringify({ name: "@pmis/api" }));
    write("repo/apps/api/.env", "A=api\n");
    fs.mkdirSync(path.join(tmp, "repo/apps/api/dist/src/db"), { recursive: true });
    fs.mkdirSync(path.join(tmp, "repo/apps/api/src"), { recursive: true });
    for (const from of ["repo/apps/api/src", "repo/apps/api/dist/src/db"]) {
      expect(findRepoRoot(path.join(tmp, from))).toBe(path.join(tmp, "repo"));
      expect(repoEnvFile(path.join(tmp, from))).toBe(path.join(tmp, "repo/.env"));
    }
  });

  it("is none outside a repo, even with a .env further up", () => {
    write(".env", "A=unrelated\n");
    write("deploy/api/dist/src/.keep", "");
    write("deploy/api/package.json", JSON.stringify({ name: "@pmis/api" }));
    expect(findRepoRoot(path.join(tmp, "deploy/api/dist/src"))).toBeNull();
    expect(repoEnvFile(path.join(tmp, "deploy/api/dist/src"))).toBeNull();
  });

  it("in a worktree is the worktree's own, never the outer checkout's", () => {
    write("repo/package.json", workspaces);
    write("repo/.env", "DATABASE_URL=outer\n");
    write("repo/.claude/worktrees/agent/package.json", workspaces);
    write("repo/.claude/worktrees/agent/apps/api/src/.keep", "");
    const from = path.join(tmp, "repo/.claude/worktrees/agent/apps/api/src");
    expect(findRepoRoot(from)).toBe(path.join(tmp, "repo/.claude/worktrees/agent"));
    expect(repoEnvFile(from)).toBeNull();
    write("repo/.claude/worktrees/agent/.env", "DATABASE_URL=inner\n");
    expect(repoEnvFile(from)).toBe(path.join(tmp, "repo/.claude/worktrees/agent/.env"));
  });
});
