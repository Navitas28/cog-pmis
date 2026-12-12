import { describe, expect, it } from "vitest";
import { jobsConfigFromEnv } from "./jobs-config";
import { assertNoSecrets } from "./jobs.service";

describe("job settings (ADR 0020)", () => {
  it("reads JOBS_WORKERS and JOBS_POLL_SECONDS", () => {
    expect(jobsConfigFromEnv({})).toEqual({ workers: true, pollingIntervalSeconds: 2 });
    expect(jobsConfigFromEnv({ JOBS_WORKERS: "false", JOBS_POLL_SECONDS: "0.5" })).toEqual({ workers: false, pollingIntervalSeconds: 0.5 });
    expect(() => jobsConfigFromEnv({ JOBS_WORKERS: "no" })).toThrow(/true or false/);
    expect(() => jobsConfigFromEnv({ JOBS_POLL_SECONDS: "0.1" })).toThrow(/at least 0.5/);
  });

  it("refuses payload keys that look like secrets, at any depth", () => {
    expect(() => assertNoSecrets({ billId: "b1", otpChallengeId: "c1", passedOn: true, recipients: [{ userId: "u1" }] })).not.toThrow();
    expect(() => assertNoSecrets({ access_token: "t" })).toThrow(/payload\.access_token/);
    expect(() => assertNoSecrets({ apiKey: "k" })).toThrow(/payload\.apiKey/);
    expect(() => assertNoSecrets({ items: [{ token: "t" }] })).toThrow(/payload\.items\[0\]\.token/);
  });
});
