import fs from "node:fs";
import path from "node:path";
import type { HelpSample } from "@pmis/shared";
import { findRepoRoot } from "../env";
import type { GuideLibrary } from "./guides";

/**
 * The only files the help module serves (ADR 0029): generated samples committed to git, by their path in the repo.
 * Real customer files in docs/samples (project.mpp, the Mantri Flora contract BOQ, sample-tower-boq.xls) are
 * gitignored or not ours to hand out and are never on this list. The name is the download key; a request is matched
 * against these names exactly and never joined into a path.
 */
export const HELP_SAMPLES: readonly { name: string; repoPath: string; description: string; contentType: string }[] = [
  {
    name: "sample-building-boq.xlsx",
    repoPath: "docs/samples/sample-building-boq.xlsx",
    description: "A building BOQ in a customer's own Excel layout, for the BOQ import wizard.",
    contentType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  },
  {
    name: "sample-building-schedule.xlsx",
    repoPath: "docs/samples/sample-building-schedule.xlsx",
    description: "A building schedule as an Excel sheet, for the schedule import.",
    contentType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  },
  {
    name: "sample-road-boq.xlsx",
    repoPath: "docs/samples/sample-road-boq.xlsx",
    description: "A road BOQ, for the road project.",
    contentType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  },
  {
    name: "sample-road-schedule.xml",
    repoPath: "docs/samples/sample-road-schedule.xml",
    description: "A road schedule in MS Project XML.",
    contentType: "application/xml",
  },
  {
    name: "tower-block-schedule.xml",
    repoPath: "e2e/fixtures/tower-block-schedule.xml",
    description: "A small tower block schedule in MS Project XML, for a new project made from a schedule file.",
    contentType: "application/xml",
  },
  {
    name: "road-centreline.kml",
    repoPath: "e2e/fixtures/road-centreline.kml",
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
 * The allow-listed samples present in the repo the API runs from, each with the guides that name it. None when the
 * API does not run inside the repo, and none when there are no guides (the empty library of loadGuideLibrary), so
 * the help module never serves samples without the guides that explain them.
 */
export function loadSamples(library: GuideLibrary, root: string | null = findRepoRoot()): SampleFile[] {
  if (!root || library.guides.length === 0) return [];
  const out: SampleFile[] = [];
  for (const s of HELP_SAMPLES) {
    const file = path.join(root, s.repoPath);
    if (!fs.existsSync(file)) continue;
    const usedBy = library.guides.filter((g) => g.markdown.includes(s.name)).map((g) => g.slug);
    out.push({ name: s.name, path: file, contentType: s.contentType, info: { name: s.name, description: s.description, sizeBytes: fs.statSync(file).size, usedBy } });
  }
  return out;
}
