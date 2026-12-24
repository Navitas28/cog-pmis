import { readFileSync, existsSync, readdirSync, writeFileSync } from "node:fs";
import { type AddressInfo } from "node:net";
import { fileURLToPath } from "node:url";
import { unzipSync, strFromU8 } from "fflate";
import { cadDrawingSchema } from "@pmis/shared";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { derive, Refusal, sniff } from "../src/derive.js";
import { IsolationError, runIsolated } from "../src/isolate.js";
import { cleanMText, normalise } from "../src/normalise.js";
import { parseDxf } from "../src/dxf.js";

const here = (p: string) => fileURLToPath(new URL(p, import.meta.url));
const FIXTURE = readFileSync(here("./fixtures/plan.dxf"), "utf8");
const GOLDEN = here("./fixtures/plan.golden.json");

describe("normalise", () => {
  const d = normalise({ text: FIXTURE, fileName: "plan.dxf", format: "dxf", converter: "test" });

  it("matches the committed golden drawing (set UPDATE_GOLDEN=1 to rewrite it)", () => {
    if (process.env.UPDATE_GOLDEN) writeFileSync(GOLDEN, JSON.stringify(d, null, 1) + "\n");
    expect(JSON.parse(JSON.stringify(d))).toEqual(JSON.parse(readFileSync(GOLDEN, "utf8")));
  });

  it("is valid against the shared schema", () => {
    expect(cadDrawingSchema.safeParse(d).success).toBe(true);
  });

  it("reads units, release and layers, with the off layer off", () => {
    expect(d.units).toEqual({ insunits: 4, unitName: "millimetres", metresPerUnit: 0.001 });
    expect(d.source.release).toBe("AC1027");
    expect(d.layers.map((l) => [l.name, l.on])).toEqual([["WALLS", true], ["HIDDEN", false], ["ROOMS", true]]);
  });

  it("expands the block insert (a 2 x 1 array) and the dimension block", () => {
    // Door: one line and one arc per instance, two instances: four paths, plus the dimension's line.
    const walls = d.layers.findIndex((l) => l.name === "WALLS");
    expect(d.paths.filter((p) => p.l === walls).length).toBeGreaterThanOrEqual(7);
    expect(d.texts.map((t) => t.s)).toContain("4000");
  });

  it("cleans text codes", () => {
    expect(d.texts.map((t) => t.s)).toContain("Living \u00d810");
    expect(cleanMText("{\\fArial|b0;Hello}\\Pworld \\S1/2;")).toBe("Hello\nworld 1/2");
  });

  it("draws solids and hatches as fills and skips paper space", () => {
    expect(d.fills).toHaveLength(2);
    expect(d.paths.some((p) => p.p.length === 4 && p.p[0] === d.paths[0]!.p[0] && p.l === d.layers.findIndex((l) => l.name === "WALLS") && p.p[2]! - p.p[0]! === 9 - 0)).toBe(false);
    expect(d.warnings.join(" ")).toMatch(/paper space/);
    expect(d.layouts).toEqual(["Layout1"]);
  });

  it("reports what it cannot draw", () => {
    expect(d.stats.unsupported).toEqual({ REGION: 1 });
    expect(d.warnings.join(" ")).toMatch(/1 REGION/);
  });

  it("finds the closed room as a region and labels it with the text inside", () => {
    const room = d.regions.find((r) => r.label === "Living \u00d810");
    expect(room).toBeTruthy();
    expect(room!.source).toBe("polyline");
    expect(room!.area).toBeGreaterThan(10_000_000);
  });

  it("gives the same rooms the same keys in a version whose extents differ", () => {
    // The next version of the sheet: the same rooms, and more drawn well to one side of them.
    const added = Array.from({ length: 40 }, (_, i) => ["0", "LINE", "8", "WALLS", "10", String(20_000 + i * 500), "20", "0", "11", String(20_000 + i * 500), "21", "9000"].join("\n")).join("\n");
    const text = FIXTURE.replace(/\r\n/g, "\n").replace(/(\nENTITIES\n[\s\S]*?)(\n\s*0\nENDSEC)/, `$1\n${added}$2`);
    const next = normalise({ text, fileName: "plan.dxf", format: "dxf", converter: "test" });
    expect(next.offset).not.toEqual(d.offset);
    expect(d.regions.length).toBeGreaterThan(0);
    expect(next.regions.map((r) => r.key)).toEqual(expect.arrayContaining(d.regions.map((r) => r.key)));
  });

  it("keeps numbers small with an offset and gives the viewer a fit box", () => {
    expect(d.robustExtents).not.toBeNull();
    expect(d.areas.length).toBeGreaterThan(0);
    for (const p of d.paths) for (const v of p.p) expect(Math.abs(v)).toBeLessThan(100_000);
  });

  it("refuses text that is not a drawing", () => {
    expect(() => parseDxf("hello\nworld\n")).toThrow();
    expect(() => parseDxf("AutoCAD Binary DXF\r\n\x1a\0")).toThrow(/Binary/);
  });
});

describe("derive", () => {
  it("sniffs the formats", () => {
    expect(sniff(Buffer.from("AC1018\0\0"))).toBe("dwg");
    expect(sniff(Buffer.from("  0\nSECTION\n  2\nHEADER\n"))).toBe("dxf");
    expect(sniff(Buffer.from("PK\x03\x04"))).toBeNull();
  });

  it("makes the drawing and a PNG thumbnail of a DXF", async () => {
    const out = await derive(Buffer.from(FIXTURE), "plan.dxf");
    expect(out.drawing.paths.length).toBeGreaterThan(5);
    expect(Buffer.from(out.thumbnail.subarray(0, 4)).toString("hex")).toBe("89504e47");
    expect(out.convertedDxf).toBeUndefined();
  });

  it("answers 415 for something that is not a drawing and 422 for a truncated one", async () => {
    await expect(derive(Buffer.from("hello world"), "x.dxf")).rejects.toMatchObject({ status: 415 });
    await expect(derive(Buffer.from("  0\nSECTION\n  2\nENTITIES\n  0\nLINE\n  8\n"), "x.dxf")).resolves.toBeTruthy();
    await expect(derive(Buffer.concat([Buffer.from("AC1018"), Buffer.alloc(64, 7)]), "x.dwg")).rejects.toBeInstanceOf(Refusal);
    await expect(derive(Buffer.concat([Buffer.from("AC1018"), Buffer.alloc(64, 7)]), "x.dwg")).rejects.toMatchObject({ status: 422 });
  });

  it("reads a DXF that starts with comments", async () => {
    const out = await derive(Buffer.from("999\r\nWritten by a tool\r\n  0\r\nSECTION\r\n  2\r\nENTITIES\r\n  0\r\nLINE\r\n  8\r\n0\r\n 10\r\n0\r\n 20\r\n0\r\n 11\r\n10\r\n 21\r\n10\r\n  0\r\nENDSEC\r\n  0\r\nEOF\r\n"), "commented.dxf");
    expect(out.drawing.paths).toHaveLength(1);
  });

  // The client DWG samples are not committed (docs/samples is ignored): this runs where they are, and skips elsewhere.
  const samples = here("../../../docs/samples/cad/");
  const dwg = existsSync(samples) ? readdirSync(samples).find((f) => /terrace.*\.dwg$/i.test(f)) : undefined;
  it.skipIf(!dwg)("converts a real DWG, with its converted DXF", async () => {
    const out = await derive(readFileSync(samples + dwg), dwg!);
    expect(out.drawing.source).toMatchObject({ format: "dwg", release: "AC1018" });
    expect(out.drawing.paths.length).toBeGreaterThan(1000);
    expect(out.convertedDxf!.length).toBeGreaterThan(1_000_000);
  }, 60_000);
});

describe("isolation", () => {
  it("stops a worker that never finishes at the timeout", async () => {
    const t0 = Date.now();
    await expect(runIsolated(here("./fixtures/spin.mjs"), {}, { timeoutMs: 400, maxHeapMb: 128 })).rejects.toBeInstanceOf(IsolationError);
    expect(Date.now() - t0).toBeLessThan(3000);
  });
  it("stops a worker that eats memory", async () => {
    await expect(runIsolated(here("./fixtures/hog.mjs"), {}, { timeoutMs: 20_000, maxHeapMb: 64 })).rejects.toThrow(/too large/);
  });
});

describe("memory outside the heap", () => {
  it("stops a worker when the process grows past its limit", async () => {
    const maxRssMb = Math.ceil(process.memoryUsage.rss() / 1024 / 1024) + 200;
    await expect(runIsolated(here("./fixtures/outside.mjs"), {}, { timeoutMs: 20_000, maxHeapMb: 64, maxRssMb })).rejects.toThrow(/too large/);
  });
});

describe("server", () => {
  let base: string;
  let close: () => void;
  beforeAll(async () => {
    // The built service, so the worker file sits beside it (npm test builds first).
    // @ts-expect-error the built service has no type declarations
    const mod = (await import("../dist/server.js")) as { server: import("node:http").Server };
    await new Promise<void>((r) => mod.server.listen(0, "127.0.0.1", r));
    base = `http://127.0.0.1:${(mod.server.address() as AddressInfo).port}`;
    close = () => mod.server.close();
  });
  afterAll(() => close());

  it("answers health", async () => {
    expect(await (await fetch(`${base}/health`)).json()).toEqual({ status: "ok" });
  });

  it("derives a DXF into a zip", async () => {
    const res = await fetch(`${base}/derive?fileName=plan.dxf`, { method: "POST", body: FIXTURE });
    expect(res.status).toBe(200);
    const z = unzipSync(new Uint8Array(await res.arrayBuffer()));
    expect(Object.keys(z).sort()).toEqual(["drawing.v1.json", "thumbnail.png"]);
    expect(cadDrawingSchema.safeParse(JSON.parse(strFromU8(z["drawing.v1.json"]!))).success).toBe(true);
  });

  it("refuses with a message for people: 415 and 422", async () => {
    const a = await fetch(`${base}/derive?fileName=a.pdf`, { method: "POST", body: "%PDF-1.4" });
    expect(a.status).toBe(415);
    expect((await a.json()).message).toMatch(/not a DWG or DXF/);
    const b = await fetch(`${base}/derive?fileName=b.dwg`, { method: "POST", body: Buffer.concat([Buffer.from("AC1018"), Buffer.alloc(64, 9)]) });
    expect(b.status).toBe(422);
    expect((await b.json()).message).toMatch(/could not be read/);
  });
});

describe("shapes some drawing programs write differently", () => {
  const dxf = (entities: (string | number)[]) => ["0", "SECTION", "2", "ENTITIES", ...entities.map(String), "0", "ENDSEC", "0", "EOF"].join("\n");
  const read = (entities: (string | number)[]) => normalise({ text: dxf(entities), fileName: "t.dxf", format: "dxf", converter: "test" });
  /** Points in the file's own numbers: the converter keeps them small with an offset. */
  const placed = (d: ReturnType<typeof read>, p: readonly number[]) => p.map((v, i) => Math.round(v + d.offset[i % 2]!));

  it("sweeps a clockwise hatch arc the way its negated angles say", () => {
    // A quarter disc: 270 to 360 clockwise is 90 degrees down to 0, so it stays above and right of the centre.
    const d = read(["0", "HATCH", "8", "A", "70", 1, "91", 1, "92", 1, "93", 3,
      "72", 1, "10", 0, "20", 0, "11", 0, "21", 1000,
      "72", 2, "10", 0, "20", 0, "40", 1000, "50", 270, "51", 360, "73", 0,
      "72", 1, "10", 1000, "20", 0, "11", 0, "21", 0,
      "97", 0, "75", 0]);
    const ring = placed(d, d.fills[0]!.ring);
    expect(Math.min(...ring)).toBeGreaterThanOrEqual(0);
    expect(Math.max(...ring)).toBe(1000);
  });

  it("mirrors solids and texts that are drawn from below", () => {
    const d = read(["0", "SOLID", "8", "A", "10", 100, "20", 0, "11", 200, "21", 0, "12", 100, "22", 100, "13", 200, "23", 100, "230", -1,
      "0", "TEXT", "8", "A", "1", "Store", "10", 100, "20", 50, "40", 10, "230", -1]);
    expect(Math.max(...placed(d, d.fills[0]!.ring).filter((_, i) => i % 2 === 0))).toBe(-100);
    expect(placed(d, [d.texts[0]!.x, d.texts[0]!.y])[0]).toBe(-100);
    expect(d.texts[0]!.ax).toBe("right");
  });

  it("offers a room that ends where it began as a region, without the closed flag", () => {
    const corners = [[0, 0], [4000, 0], [4000, 3000], [0, 3000], [0, 0]].flatMap(([x, y]) => ["10", x!, "20", y!]);
    // Other lines around it, so the sheet's fit box is a sheet's and not the one room's.
    const around = Array.from({ length: 100 }, (_, i) => ["0", "LINE", "8", "A", "10", (i % 10) * 1000, "20", Math.floor(i / 10) * 1000, "11", (i % 10) * 1000 + 100, "21", Math.floor(i / 10) * 1000]).flat();
    const d = read(["0", "LWPOLYLINE", "8", "A", "90", 5, "70", 0, ...corners, ...around]);
    expect(d.regions).toHaveLength(1);
  });
});
