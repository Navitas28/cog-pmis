/**
 * Reads email caught by the local Mailpit from docker compose (ADR 0020), through its HTTP API.
 * Mailpit is shared by every checkout and test run, so a test sends to an address of its own (`uniqueAddress`)
 * and reads only that mailbox. No Playwright imports, so API tests use it too.
 */
const MAILPIT_URL = process.env.MAILPIT_URL || "http://localhost:8035";

export interface Email {
  id: string;
  from: string;
  to: string[];
  subject: string;
  text: string;
  html: string;
}

interface Address {
  Name: string;
  Address: string;
}

/** An address no other run uses, for example `approvals-k3x9q2-1734001234567@pmis.test`. */
export function uniqueAddress(label = "test") {
  return `${label}-${Math.random().toString(36).slice(2, 8)}-${Date.now()}@pmis.test`;
}

async function mailpit<T>(path: string): Promise<T> {
  const res = await fetch(`${MAILPIT_URL}/api/v1/${path}`);
  if (!res.ok) throw new Error(`Mailpit ${path}: HTTP ${res.status} (is it running? docker compose up -d mailpit)`);
  return (await res.json()) as T;
}

/** Every message to `address`, oldest first, with its text and HTML. */
export async function mailbox(address: string): Promise<Email[]> {
  const found = await mailpit<{ messages: { ID: string }[] }>(`search?query=${encodeURIComponent(`to:"${address}"`)}&limit=50`);
  const messages = await Promise.all(
    found.messages.map((m) =>
      mailpit<{ ID: string; From: Address; To: Address[]; Subject: string; Text: string; HTML: string }>(`message/${m.ID}`),
    ),
  );
  return messages.reverse().map((m) => ({
    id: m.ID,
    from: m.From.Address,
    to: m.To.map((a) => a.Address),
    subject: m.Subject,
    text: m.Text,
    html: m.HTML,
  }));
}

/** Waits until `address` has at least `count` messages (sending runs in background jobs) and returns them all. */
export async function waitForEmails(address: string, count = 1, timeoutMs = 15_000): Promise<Email[]> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const messages = await mailbox(address);
    if (messages.length >= count) return messages;
    if (Date.now() > deadline) throw new Error(`Expected ${count} email(s) to ${address}, found ${messages.length}`);
    await new Promise((r) => setTimeout(r, 250));
  }
}
