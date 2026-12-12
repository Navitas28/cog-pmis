import { Injectable } from "@nestjs/common";
import { XMLParser, XMLValidator } from "fast-xml-parser";
import { type ImportCell, type ImportFileReader, type ImportWorkbook, RegisterImportReader } from "./reader";

/** MS Project link types: 0 finish-to-finish, 1 finish-to-start, 2 start-to-finish, 3 start-to-start. */
const LINK_KIND: Record<string, string> = { "0": "FF", "1": "FS", "2": "SF", "3": "SS" };
/** LinkLag is in tenths of a minute; MS Project's default working day is 8 hours. */
const LAG_UNITS_PER_DAY = 8 * 60 * 10;

const SHEET = "Tasks";

type Node = Record<string, unknown>;
const str = (v: unknown) => (v === undefined || v === null || v === "" ? null : String(v).trim() || null);
const list = (parent: unknown, child: string) => ((parent as Record<string, Node[] | undefined> | undefined)?.[child] ?? []) as Node[];

/** The start of a file, without a byte order mark and leading space. */
const head = (bytes: Buffer) => bytes.subarray(0, 1024).toString("utf8").replace(/^\uFEFF/, "").trimStart();

/**
 * MS Project XML exports (File > Save As > XML), for schedule activities (domain model 11). Gives one table of tasks
 * whose headers are MS Project's column names, so the activity definition's labels and aliases match them: Unique ID,
 * WBS (the outline number when a task has no WBS code), Name, Start, Finish, Predecessors written MS Project style
 * with type and lag in days ("1.1SS+1d"), Resource Names (the first assigned resource) and one column per custom
 * field that has an alias (a "Location" or "BOQ items" field links activities to work). The project summary task and
 * blank rows are left out. A link to a task the file does not have reads "UID 99", which the import reports.
 */
@Injectable()
@RegisterImportReader()
export class MsProjectReader implements ImportFileReader {
  readonly key = "msproject";
  readonly extensions = [".xml"];
  readonly entities = ["activity"] as const;

  accepts({ bytes }: { name: string; bytes: Buffer }) {
    const h = head(bytes);
    return h.startsWith("<?xml") || h.startsWith("<Project");
  }

  async open(bytes: Buffer, opts: { maxRows: number }): Promise<ImportWorkbook> {
    const text = bytes.toString("utf8").replace(/^\uFEFF/, "");
    if (XMLValidator.validate(text) !== true) throw new Error("This XML file could not be read. Export the schedule from MS Project as XML.");
    const parser = new XMLParser({
      ignoreAttributes: true,
      parseTagValue: false,
      isArray: (name) => ["Task", "PredecessorLink", "ExtendedAttribute", "Resource", "Assignment"].includes(name),
    });
    const project = (parser.parse(text) as Node).Project as Node | undefined;
    const tasks = project ? list(project.Tasks, "Task") : [];
    if (!project || !project.Tasks) throw new Error("This XML file is not an MS Project schedule (no <Project> with <Tasks>).");

    // Custom fields with an alias become columns named by it, in the order the project defines them.
    const aliases: { id: string; alias: string }[] = [];
    for (const ea of list(project.ExtendedAttributes, "ExtendedAttribute")) {
      const id = str(ea.FieldID);
      const alias = str(ea.Alias);
      if (id && alias && !aliases.some((a) => a.id === id)) aliases.push({ id, alias });
    }
    const resources = new Map<string, string>();
    for (const r of list(project.Resources, "Resource")) {
      const uid = str(r.UID);
      const name = str(r.Name);
      if (uid && name) resources.set(uid, name);
    }
    const ownerOf = new Map<string, string>();
    for (const a of list(project.Assignments, "Assignment")) {
      const task = str(a.TaskUID);
      const res = resources.get(str(a.ResourceUID) ?? "");
      if (task && res && !ownerOf.has(task)) ownerOf.set(task, res);
    }

    const kept = tasks.filter((t) => str(t.OutlineLevel) !== "0" && str(t.UID) !== "0" && str(t.IsNull) !== "1" && str(t.Name) && str(t.UID));
    if (kept.length > opts.maxRows) throw new Error(`The schedule has more than ${opts.maxRows.toLocaleString("en-IN")} tasks. Split the file and import the parts one after another.`);
    const wbsOf = new Map(kept.map((t) => [str(t.UID)!, str(t.WBS) ?? str(t.OutlineNumber) ?? str(t.ID) ?? str(t.UID)!]));

    const rows: ImportCell[][] = [["Unique ID", "WBS", "Name", "Start", "Finish", "Predecessors", "Resource Names", ...aliases.map((a) => a.alias)]];
    for (const t of kept) {
      const uid = str(t.UID)!;
      const links = list(t, "PredecessorLink").map((l) => {
        const pred = str(l.PredecessorUID) ?? "";
        const wbs = wbsOf.get(pred);
        if (!wbs) return `UID ${pred}`;
        const kind = LINK_KIND[str(l.Type) ?? "1"] ?? "FS";
        const lag = Math.round(Number(str(l.LinkLag) ?? 0) / LAG_UNITS_PER_DAY) || 0;
        return `${wbs}${kind === "FS" && !lag ? "" : kind}${lag > 0 ? `+${lag}d` : lag < 0 ? `${lag}d` : ""}`;
      });
      const custom = new Map(list(t, "ExtendedAttribute").map((ea) => [str(ea.FieldID) ?? "", str(ea.Value)]));
      rows.push([uid, wbsOf.get(uid)!, str(t.Name), date(t.Start), date(t.Finish), links.length ? links.join(", ") : null, ownerOf.get(uid) ?? null, ...aliases.map((a) => custom.get(a.id) ?? null)]);
    }
    const table = { rows, texts: rows.map((r) => r.map((c) => (c === null ? null : String(c)))) };
    return {
      sheets: [SHEET],
      table: (sheet) => {
        if (sheet !== SHEET) throw new Error(`The file has no sheet "${sheet}".`);
        return table;
      },
    };
  }
}

/** An MS Project date and time ("2026-10-01T08:00:00") as its day. */
function date(v: unknown): string | null {
  const s = str(v);
  return s && /^\d{4}-\d{2}-\d{2}/.test(s) ? s.slice(0, 10) : s;
}
