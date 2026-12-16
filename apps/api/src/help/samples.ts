import fs from "node:fs";
import path from "node:path";
import type { HelpSample } from "@pmis/shared";
import type { GuideLibrary } from "./guides";

/** The folder inside the guides folder that holds the sample files, so guides and their samples ship together. */
export const SAMPLE_FOLDER = "files";

/**
 * The only files the help module serves (ADR 0029): samples committed to git in docs/guides/files, which the e2e
 * tests use too. Every one is invented, its project, places and people included. Files in docs/samples are gitignored
 * customer files or not ours to hand out and are never on this list. The name is the file name and the download key;
 * a request is matched against these names exactly and never joined into a path.
 */
export const HELP_SAMPLES: readonly { name: string; description: string; contentType: string }[] = [
  {
    name: "sample-building-boq.xlsx",
    description: "A building BOQ in a customer's own Excel layout, for the BOQ import wizard.",
    contentType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  },
  {
    name: "sample-building-schedule.xlsx",
    description: "A building schedule as an Excel sheet, for the schedule import.",
    contentType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  },
  {
    name: "sample-road-boq.xlsx",
    description: "A road BOQ, for the road project.",
    contentType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  },
  {
    name: "sample-road-schedule.xml",
    description: "A road schedule in MS Project XML.",
    contentType: "application/xml",
  },
  {
    name: "tower-block-schedule.xml",
    description: "A small tower block schedule in MS Project XML, for a new project made from a schedule file.",
    contentType: "application/xml",
  },
  {
    name: "tamarind-grove-programme.xml",
    description: "The MS Project programme of an invented project of two towers, for a new project made from a schedule file.",
    contentType: "application/xml",
  },
  {
    name: "tamarind-grove-contract-boq.xlsx",
    description: "The contract BOQ of the same project, numbered its own way, for pairing with the draft BOQ items.",
    contentType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  },
  {
    name: "neelvana-residency-p6.xer",
    description: "A Primavera P6 schedule in XER, for a schedule import that needs the schedule converter.",
    contentType: "application/octet-stream",
  },
  {
    name: "road-centreline.kml",
    description: "A road centreline in KML, for the alignment of the road project.",
    contentType: "application/vnd.google-earth.kml+xml",
  },
];

export interface SampleFile {
  name: string;
  path: string;
  contentType: string;
  info: HelpSample;
}

/**
 * The allow-listed samples present in the files folder beside the guides, each with the guides that name it. None
 * when there are no guides (the empty library of loadGuideLibrary), so the help module never serves samples without
 * the guides that explain them. The samples follow the guides: from docs/guides/files in a checkout, and from the
 * files folder under GUIDES_DIR in a deployment.
 */
export function loadSamples(library: GuideLibrary): SampleFile[] {
  if (!library.dir || library.guides.length === 0) return [];
  const out: SampleFile[] = [];
  for (const s of HELP_SAMPLES) {
    const file = path.join(library.dir, SAMPLE_FOLDER, s.name);
    if (!fs.existsSync(file)) continue;
    const usedBy = library.guides.filter((g) => g.markdown.includes(s.name)).map((g) => g.slug);
    out.push({ name: s.name, path: file, contentType: s.contentType, info: { name: s.name, description: s.description, sizeBytes: fs.statSync(file).size, usedBy } });
  }
  return out;
}
