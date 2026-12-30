import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PDF_UNAVAILABLE, PdfConverterClient } from "./pdf-converter.client";
import { PdfReader } from "./pdf.reader";

const pdf = Buffer.from("%PDF-1.7 test");

describe("PDF reader", () => {
  let server: Server;
  let url: string;
  let reply: { status: number; body: unknown };

  beforeAll(async () => {
    server = createServer((req, res) => {
      req.resume();
      req.on("end", () => {
        res.writeHead(reply.status, { "content-type": "application/json" });
        res.end(JSON.stringify(reply.body));
      });
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterAll(() => server.close());

  const reader = (at: string | null = url) => new PdfReader(new PdfConverterClient({ url: at, timeoutMs: 5000 }));

  it("takes PDFs and photos, by their first bytes", () => {
    expect(reader().accepts({ name: "boq.jpg", bytes: Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0]) })).toBe(true);
    expect(reader().accepts({ name: "boq.png", bytes: Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d]) })).toBe(true);
    expect(reader().accepts({ name: "boq.bin", bytes: pdf })).toBe(true);
    expect(reader().accepts({ name: "boq.pdf", bytes: Buffer.from("PK\u0003\u0004") })).toBe(false);
  });

  it("reads the converter's tables as sheets, keeping codes as written", async () => {
    reply = { status: 200, body: { tables: [{ name: "BOQ", rows: [["Item No.", "Description"], ["1.10", "Excavation"], [null, "in all soils"]] }] } };
    const book = await reader().open(await reader().prepare({ name: "boq.pdf", bytes: pdf }), { maxRows: 100 });
    expect(book.sheets).toEqual(["BOQ"]);
    expect(book.table("BOQ").texts).toEqual([["Item No.", "Description"], ["1.10", "Excavation"], [null, "in all soils"]]);
  });

  it("gives the converter's refusal as it is, without retrying", async () => {
    reply = { status: 422, body: { error: "scanned", message: "This PDF has no text." } };
    await expect(reader().prepare({ name: "boq.pdf", bytes: pdf })).rejects.toMatchObject({ message: "This PDF has no text.", retryable: false });
  });

  it("asks to try again when the converter is busy or not configured", async () => {
    reply = { status: 503, body: {} };
    await expect(reader().prepare({ name: "boq.pdf", bytes: pdf })).rejects.toMatchObject({ message: PDF_UNAVAILABLE, retryable: true });
    await expect(reader(null).prepare({ name: "boq.pdf", bytes: pdf })).rejects.toMatchObject({ retryable: true });
  });
});
