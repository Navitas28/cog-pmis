import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import type { ScheduleDocument } from "@pmis/shared";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { CONVERSION_UNAVAILABLE, ScheduleConversionError, ScheduleConverterClient } from "./schedule-converter.client";

const doc: ScheduleDocument = {
  version: 1,
  source: { format: "xer", fileName: "plan.xer" },
  projects: [
    {
      id: "1",
      name: "Plant",
      calendars: [],
      wbs: [],
      activities: [{ id: "10", activityId: "A1000", name: "Mobilise", summary: false, milestone: false }],
      relationships: [],
      activityCodes: [],
      udfDefinitions: [],
      resources: [],
      assignments: [],
      baselines: [],
    },
  ],
  warnings: [],
};

/** What the stub converter answers, by the file name the client sends. */
type Reply = (req: IncomingMessage, body: Buffer, res: ServerResponse) => void;
const json = (res: ServerResponse, status: number, body: unknown) => {
  res.writeHead(status, { "content-type": "application/json" });
  res.end(JSON.stringify(body));
};
const replies: Record<string, Reply> = {
  "ok.xer": (req, body, res) => (req.headers["content-type"] === "application/octet-stream" && body.toString() === "ERMHDR bytes" ? json(res, 200, doc) : json(res, 400, { error: "bad_request", message: "wrong request" })),
  "type.xer": (_q, _b, res) => json(res, 415, { error: "unsupported_format", message: "This file type is not supported. Upload MPP, MPX, MSPDI, XER or PMXML." }),
  "broken.xer": (_q, _b, res) => json(res, 422, { error: "unreadable", message: "The file could not be read: unexpected end of table TASK." }),
  "bare.xer": (_q, _b, res) => {
    res.writeHead(422);
    res.end();
  },
  "large.xer": (_q, _b, res) => json(res, 413, { error: "too_large", message: "The file is 60 MB; the limit is 50 MB." }),
  "crash.xer": (_q, _b, res) => json(res, 500, { error: "internal", message: "NullPointerException" }),
  "odd.xer": (_q, _b, res) => json(res, 200, { version: 2, projects: [] }),
  "slow.xer": () => {
    /* never answers */
  },
};

let server: Server;
let base: string;
const client = (url: string | null = base, timeoutMs = 2000) => new ScheduleConverterClient({ url, timeoutMs });

beforeAll(async () => {
  server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => chunks.push(c));
    req.on("end", () => {
      const url = new URL(req.url ?? "/", "http://stub");
      if (req.method === "GET" && url.pathname === "/health") return json(res, 200, { status: "ok" });
      if (req.method !== "POST" || url.pathname !== "/convert") return json(res, 404, { error: "not_found", message: "no" });
      const reply = replies[url.searchParams.get("fileName") ?? ""];
      if (reply) reply(req, Buffer.concat(chunks), res);
      else json(res, 400, { error: "bad", message: "no stub" });
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(async () => {
  server.closeAllConnections();
  await new Promise((resolve) => server.close(resolve));
});

const failure = async (p: Promise<unknown>) => {
  const e = await p.then(
    () => null,
    (x: unknown) => x,
  );
  expect(e).toBeInstanceOf(ScheduleConversionError);
  return e as ScheduleConversionError;
};

describe("Schedule converter client", () => {
  it("posts the file's bytes and gives back the checked schedule document", async () => {
    await expect(client().convert(Buffer.from("ERMHDR bytes"), "ok.xer")).resolves.toEqual(doc);
    await expect(client().health()).resolves.toBe(true);
  });

  it("fails for good with the converter's own message when it refuses the file (415, 422, 413)", async () => {
    expect(await failure(client().convert(Buffer.from("x"), "type.xer"))).toMatchObject({ retryable: false, status: 415, code: "unsupported_format", message: "This file type is not supported. Upload MPP, MPX, MSPDI, XER or PMXML." });
    expect(await failure(client().convert(Buffer.from("x"), "broken.xer"))).toMatchObject({ retryable: false, status: 422, message: "The file could not be read: unexpected end of table TASK." });
    expect(await failure(client().convert(Buffer.from("x"), "bare.xer"))).toMatchObject({ retryable: false, status: 422, message: "The file could not be read." });
    expect(await failure(client().convert(Buffer.from("x"), "large.xer"))).toMatchObject({ retryable: false, status: 413, message: "The file is 60 MB; the limit is 50 MB." });
  });

  it("refuses an answer that does not follow the schedule document contract, for good", async () => {
    expect(await failure(client().convert(Buffer.from("x"), "odd.xer"))).toMatchObject({ retryable: false, message: "Schedule conversion returned an unexpected result." });
  });

  it("is a passing failure, to try again, when the converter is down, crashes, is too slow or is not configured", async () => {
    expect(await failure(client().convert(Buffer.from("x"), "crash.xer"))).toMatchObject({ retryable: true, status: 500, message: CONVERSION_UNAVAILABLE });
    expect(await failure(client("http://127.0.0.1:1").convert(Buffer.from("x"), "ok.xer"))).toMatchObject({ retryable: true, message: CONVERSION_UNAVAILABLE });
    expect(await failure(client(base, 300).convert(Buffer.from("x"), "slow.xer"))).toMatchObject({ retryable: true, message: `${CONVERSION_UNAVAILABLE} The file took too long to convert.` });
    expect(await failure(client(null).convert(Buffer.from("x"), "ok.xer"))).toMatchObject({ retryable: true, message: CONVERSION_UNAVAILABLE });
    expect(CONVERSION_UNAVAILABLE).toBe("Schedule conversion is unavailable; upload MS Project XML.");
    await expect(client("http://127.0.0.1:1").health()).resolves.toBe(false);
    await expect(client(null).health()).resolves.toBe(false);
  });
});
