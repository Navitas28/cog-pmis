/**
 * A small ASCII DXF reader: groups of (code, value) lines, gathered into entities, with the sections the converter
 * needs (header variables, layers, blocks, model space entities, layout names). Binary DXF is not accepted.
 * It reads text only and runs no code from the file; the converter's worker has a time and memory cap besides.
 */

export interface Ent {
  type: string;
  codes: number[];
  vals: string[];
}

export interface Layer {
  name: string;
  /** ACI colour index; negative when the layer is off. */
  color: number;
  trueColor: number | null;
  flags: number;
}

export interface Block {
  name: string;
  basePoint: [number, number];
  flags: number;
  /** A BLOCK with an external reference path in group 1. */
  xrefPath: string | null;
  ents: Ent[];
}

export interface DxfDoc {
  header: Map<string, string>;
  layers: Map<string, Layer>;
  blocks: Map<string, Block>;
  /** Model space, in file order. */
  ents: Ent[];
  layouts: string[];
}

export class DxfError extends Error {}

/** First value of `code`, as a number; `fallback` when it is missing or not a number. */
export function num(e: Ent, code: number, fallback = 0, nth = 0): number {
  let seen = 0;
  for (let i = 0; i < e.codes.length; i++) {
    if (e.codes[i] === code && seen++ === nth) {
      const v = parseFloat(e.vals[i]!);
      return Number.isFinite(v) ? v : fallback;
    }
  }
  return fallback;
}

export function has(e: Ent, code: number): boolean {
  return e.codes.includes(code);
}

export function str(e: Ent, code: number): string | null {
  const i = e.codes.indexOf(code);
  return i < 0 ? null : e.vals[i]!;
}

/** All values of `code`, in order, as numbers. */
export function nums(e: Ent, code: number): number[] {
  const out: number[] = [];
  for (let i = 0; i < e.codes.length; i++) if (e.codes[i] === code) out.push(parseFloat(e.vals[i]!));
  return out;
}

export function parseDxf(text: string): DxfDoc {
  // Binary DXF starts with a fixed sentinel; anything else must look like text groups.
  if (text.startsWith("AutoCAD Binary DXF")) throw new DxfError("Binary DXF files are not supported. Save the drawing as ASCII DXF.");
  const lines = text.split("\n");
  if (lines.length < 6) throw new DxfError("This is not a DXF drawing.");

  const doc: DxfDoc = { header: new Map(), layers: new Map(), blocks: new Map(), ents: [], layouts: [] };
  let section = "";
  let cur: Ent | null = null;
  let block: Block | null = null;
  let headerVar: string | null = null;
  let sawSection = false;
  let sectionNext = false;

  const finish = (e: Ent) => {
    if (section === "ENTITIES") doc.ents.push(e);
    else if (section === "BLOCKS") {
      if (e.type === "BLOCK") {
        block = {
          name: str(e, 2) ?? "",
          basePoint: [num(e, 10), num(e, 20)],
          flags: num(e, 70),
          xrefPath: (num(e, 70) & 4) !== 0 ? (str(e, 1) ?? str(e, 3) ?? "") : null,
          ents: [],
        };
        doc.blocks.set(block.name, block);
      } else if (e.type === "ENDBLK") block = null;
      else block?.ents.push(e);
    } else if (section === "TABLES" && e.type === "LAYER") {
      const name = str(e, 2);
      if (name !== null) {
        const tc = e.codes.indexOf(420);
        doc.layers.set(name, { name, color: num(e, 62, 7), trueColor: tc >= 0 ? parseInt(e.vals[tc]!, 10) : null, flags: num(e, 70) });
      }
    } else if (section === "OBJECTS" && e.type === "LAYOUT") {
      const name = str(e, 1);
      if (name && name.toLowerCase() !== "model") doc.layouts.push(name);
    }
  };

  for (let i = 0; i + 1 < lines.length; i += 2) {
    const code = parseInt(lines[i]!, 10);
    if (!Number.isFinite(code)) throw new DxfError(`This is not a DXF drawing (line ${i + 1}).`);
    let val = lines[i + 1]!;
    if (val.endsWith("\r")) val = val.slice(0, -1);

    if (code === 0) {
      if (cur) finish(cur);
      cur = null;
      if (val === "SECTION") {
        sawSection = true;
        sectionNext = true;
        continue;
      }
      if (val === "ENDSEC") {
        section = "";
        headerVar = null;
        continue;
      }
      if (val === "EOF") break;
      if (section === "HEADER") continue;
      cur = { type: val, codes: [], vals: [] };
      continue;
    }
    if (sectionNext && code === 2) {
      section = val.trim();
      sectionNext = false;
      continue;
    }
    if (section === "HEADER") {
      if (code === 9) headerVar = val.trim();
      else if (headerVar && !doc.header.has(headerVar)) doc.header.set(headerVar, val.trim());
      continue;
    }
    if (cur) {
      cur.codes.push(code);
      cur.vals.push(val.trim());
    }
  }
  if (cur) finish(cur);
  if (!sawSection) throw new DxfError("This is not a DXF drawing.");
  return doc;
}
