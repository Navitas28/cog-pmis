/**
 * One-time sign-in to the Cognecto YouTube channel for the help-video uploader.
 *
 * Runs the OAuth 2.0 loopback flow for a Desktop app client (with PKCE), asks for offline access and
 * writes the refresh token to the repo-root `.env` as YOUTUBE_REFRESH_TOKEN. The token is never printed.
 * Reads YOUTUBE_CLIENT_ID and YOUTUBE_CLIENT_SECRET from the environment or from the repo-root `.env`
 * (the main checkout's, also when run from a git worktree).
 *
 * Usage: npx tsx tools/help-videos/youtube-login.ts
 */
import { execFileSync, spawn } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { dirname, join, resolve } from "node:path";

const SCOPES = [
  "https://www.googleapis.com/auth/youtube.upload",
  "https://www.googleapis.com/auth/youtube",
  "https://www.googleapis.com/auth/youtube.force-ssl",
];

function repoRootEnvPath(): string {
  const commonDir = execFileSync("git", ["rev-parse", "--path-format=absolute", "--git-common-dir"], { encoding: "utf8" }).trim();
  return join(dirname(resolve(commonDir)), ".env");
}

function readVar(envText: string, name: string): string {
  const fromEnv = process.env[name];
  if (fromEnv) return fromEnv;
  const line = envText.split("\n").find((l) => l.startsWith(`${name}=`));
  const value = line?.slice(name.length + 1).trim().replace(/^"(.*)"$/, "$1");
  if (!value) throw new Error(`${name} is missing from the environment and from .env`);
  return value;
}

function writeVar(envPath: string, name: string, value: string): void {
  const text = readFileSync(envPath, "utf8");
  const lines = text.split("\n");
  const index = lines.findIndex((l) => l.startsWith(`${name}=`));
  if (index >= 0) lines[index] = `${name}=${value}`;
  else {
    if (lines[lines.length - 1] === "") lines.pop();
    lines.push(`${name}=${value}`, "");
  }
  writeFileSync(envPath, lines.join("\n"));
}

function base64url(buffer: Buffer): string {
  return buffer.toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

async function main(): Promise<void> {
  const envPath = repoRootEnvPath();
  const envText = readFileSync(envPath, "utf8");
  const clientId = readVar(envText, "YOUTUBE_CLIENT_ID");
  const clientSecret = readVar(envText, "YOUTUBE_CLIENT_SECRET");

  const verifier = base64url(randomBytes(32));
  const challenge = base64url(createHash("sha256").update(verifier).digest());
  const state = base64url(randomBytes(16));

  const server = createServer();
  await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
  const redirectUri = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  const code = await new Promise<string>((ok, fail) => {
    server.on("request", (req, res) => {
      const url = new URL(req.url ?? "/", redirectUri);
      const error = url.searchParams.get("error");
      const got = url.searchParams.get("code");
      if (url.searchParams.get("state") !== state || (!got && !error)) {
        res.writeHead(400).end("Unexpected request.");
        return;
      }
      res.writeHead(200, { "Content-Type": "text/plain; charset=utf-8" });
      res.end(error ? `Sign-in failed: ${error}. You can close this tab.` : "Signed in. You can close this tab and go back to the terminal.");
      if (error) fail(new Error(`Google refused the sign-in: ${error}`));
      else ok(got as string);
    });

    const auth = new URL("https://accounts.google.com/o/oauth2/v2/auth");
    auth.search = new URLSearchParams({
      client_id: clientId,
      redirect_uri: redirectUri,
      response_type: "code",
      scope: SCOPES.join(" "),
      access_type: "offline",
      prompt: "consent",
      code_challenge: challenge,
      code_challenge_method: "S256",
      state,
    }).toString();
    console.log("Opening the browser. Sign in with the Google account that owns the Cognecto channel, and choose the Cognecto channel if asked.");
    console.log(`If no browser opens, visit:\n${auth.toString()}\n`);
    spawn("open", [auth.toString()], { stdio: "ignore", detached: true }).unref();
  });
  server.close();

  const tokenResponse = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      code,
      client_id: clientId,
      client_secret: clientSecret,
      redirect_uri: redirectUri,
      grant_type: "authorization_code",
      code_verifier: verifier,
    }),
  });
  const tokens = (await tokenResponse.json()) as { access_token?: string; refresh_token?: string; scope?: string; error?: string; error_description?: string };
  if (!tokenResponse.ok || !tokens.access_token) {
    throw new Error(`Token exchange failed: ${tokens.error ?? tokenResponse.status} ${tokens.error_description ?? ""}`.trim());
  }
  if (!tokens.refresh_token) throw new Error("Google returned no refresh token. Remove the app's access at myaccount.google.com/permissions and run this again.");
  const missing = SCOPES.filter((s) => !(tokens.scope ?? "").split(" ").includes(s));
  if (missing.length > 0) throw new Error(`These permissions were not granted, tick them all on the consent screen: ${missing.join(", ")}`);

  const channelResponse = await fetch("https://www.googleapis.com/youtube/v3/channels?part=snippet&mine=true", {
    headers: { Authorization: `Bearer ${tokens.access_token}` },
  });
  const channels = (await channelResponse.json()) as { items?: { id: string; snippet: { title: string; customUrl?: string } }[]; error?: { message: string } };
  if (!channelResponse.ok) throw new Error(`Could not read the channel: ${channels.error?.message ?? channelResponse.status}`);
  const channel = channels.items?.[0];
  if (!channel) throw new Error("This Google account has no YouTube channel. Sign in again and pick the Cognecto channel.");

  writeVar(envPath, "YOUTUBE_REFRESH_TOKEN", tokens.refresh_token);
  console.log(`Signed in to channel "${channel.snippet.title}" (${channel.snippet.customUrl ?? "no handle"}, id ${channel.id}).`);
  console.log(`Saved YOUTUBE_REFRESH_TOKEN to ${envPath}.`);
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
