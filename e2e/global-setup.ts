import { CONVERTER_ABSENT, converterUrl } from "./converter";

/**
 * Checks that the schedule converter from docker compose (ADR 0025) answers before any test runs. MPP, XER, P6 XML and
 * MPX schedules need it; MS Project XML does not. When it is down the run goes on: tests that need it skip with the
 * reason (`needsConverter` in e2e/converter.ts), and the converter-free tests still cover the flow.
 * E2E_REQUIRE_CONVERTER=1 makes a missing converter fail the run instead, for machines that are meant to have it.
 */
export default async function globalSetup() {
  const url = converterUrl();
  const up = await healthy(url);
  if (up) return;
  const message = `The schedule converter is not answering at ${url}/health. Start it with \`docker compose up -d\` (service schedule-converter); tests that need it are skipped.`;
  if (process.env.E2E_REQUIRE_CONVERTER === "1") throw new Error(message);
  console.warn(`\n${message}\n`);
  // Workers start after global setup and inherit its environment.
  process.env[CONVERTER_ABSENT] = "1";
}

/** Whether GET /health answers 200, waiting up to 20 s for a converter that is still starting. */
async function healthy(url: string): Promise<boolean> {
  const until = Date.now() + 20_000;
  for (;;) {
    try {
      const res = await fetch(`${url}/health`, { signal: AbortSignal.timeout(2_000) });
      if (res.ok) return true;
    } catch {
      // Not listening (yet).
    }
    if (Date.now() > until) return false;
    await new Promise((r) => setTimeout(r, 1_000));
  }
}
