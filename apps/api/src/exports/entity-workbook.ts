/**
 * Excel files built from entity definitions (domain model 20.3, ADR 0021): exports of rows, and import templates.
 * Columns come from the definition and the caller's field visibility, so a field the role does not see has no column
 * at all rather than an empty one (ADR 0019).
 */
import {
  allowedValues,
  type DefinitionContext,
  type EntityDefinition,
  type ExportDefinition,
  exportFields,
  fieldGuidance,
  type FieldDef,
  fieldHeader,
  importFields,
  type SensitivityTag,
  valueLabel,
  withLabels,
} from "@pmis/shared";
import ExcelJS from "exceljs";

type Label = (key: string, form: "one" | "many") => string;

const NUM_FMT: Partial<Record<FieldDef["type"], string>> = { money: "#,##0.00", quantity: "#,##0.####", integer: "0" };

/** A sheet name Excel accepts: at most 31 characters, none of []:*?/\. */
const sheetName = (def: ExportDefinition, label: Label) => withLabels(def.title, label).replace(/[[\]:*?/\\]/g, " ").slice(0, 31);

const newWorkbook = () => {
  const wb = new ExcelJS.Workbook();
  wb.creator = "Cognecto PMIS";
  return wb;
};

/** A cell value for a field: numbers as numbers, dates as dates, allowed values by their label. */
function cellValue(field: FieldDef, v: unknown, label: Label): ExcelJS.CellValue {
  if (v === null || v === undefined || v === "") return null;
  switch (field.type) {
    case "money":
    case "quantity":
    case "integer":
      return Number(v);
    case "date":
      return new Date(`${String(v).slice(0, 10)}T00:00:00Z`);
    case "boolean":
      return v ? "Yes" : "No";
    case "enum":
      return valueLabel(field, String(v), label);
    case "enum_list":
      return (Array.isArray(v) ? v : [v]).map((x) => valueLabel(field, String(x), label)).join(", ");
    default:
      return Array.isArray(v) ? v.join(", ") : String(v);
  }
}

/**
 * Rows of an entity as one sheet. Rows come in the order given (outline order for trees); tree rows are indented by
 * depth and parents are bold, with leaf-only fields empty. Computed fields missing from a row are worked out from it.
 */
export async function entityWorkbook(def: ExportDefinition, rows: readonly Record<string, unknown>[], opts: { label: Label; visible: readonly SensitivityTag[] }): Promise<Buffer> {
  const columns = exportFields(def, opts.visible);
  const wb = newWorkbook();
  const ws = wb.addWorksheet(sheetName(def, opts.label), { views: [{ state: "frozen", ySplit: 1 }] });
  ws.columns = columns.map((c) => ({ header: fieldHeader(c, opts.label), key: c.key, width: c.width ?? 14 }));
  ws.getRow(1).font = { bold: true };
  for (const source of rows) {
    const r: Record<string, unknown> = { ...source };
    for (const f of columns) if (f.computed && !(f.key in r)) r[f.key] = f.computed.compute(r);
    const leaf = def.tree ? Boolean(r[def.tree.leafField]) : true;
    const row = ws.addRow(Object.fromEntries(columns.map((c) => [c.key, c.leafOnly && !leaf ? null : cellValue(c, r[c.key], opts.label)])));
    if (!leaf) row.font = { bold: true };
    columns.forEach((c, i) => {
      const cell = row.getCell(i + 1);
      if (NUM_FMT[c.type]) cell.numFmt = NUM_FMT[c.type]!;
      if (c.type === "date") cell.numFmt = "yyyy-mm-dd";
      if (def.tree && c.key === def.tree.indentField) cell.alignment = { indent: Math.min(Number(r[def.tree.depthField] ?? 0), 10) };
    });
  }
  return Buffer.from(await wb.xlsx.writeBuffer());
}

/**
 * An import template (domain model 20.2): the input fields the role sees as headers, a guidance row under them
 * (required or optional, what the cell holds, allowed values), and drop-downs on columns with allowed values.
 */
export async function templateWorkbook(def: EntityDefinition, opts: { label: Label; visible: readonly SensitivityTag[]; pack?: DefinitionContext["pack"] }): Promise<Buffer> {
  // Fields only the import itself writes (importHidden) are no column for people to fill.
  const fields = importFields(def, opts.visible).filter((f) => !f.importHidden);
  const ctx: DefinitionContext = { label: opts.label, pack: opts.pack };
  const wb = newWorkbook();
  const ws = wb.addWorksheet(sheetName(def, opts.label), { views: [{ state: "frozen", ySplit: 2 }] });
  ws.columns = fields.map((f) => ({ header: fieldHeader(f, opts.label), key: f.key, width: Math.max(f.width ?? 14, 18) }));
  const header = ws.getRow(1);
  header.font = { bold: true };
  fields.forEach((f, i) => {
    if (f.required) header.getCell(i + 1).fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFEDEBFD" } };
  });
  const guide = ws.addRow(fields.map((f) => fieldGuidance(f, ctx)));
  guide.font = { italic: true, color: { argb: "FF616A7A" }, size: 9 };
  guide.alignment = { wrapText: true, vertical: "top" };
  guide.height = 48;
  fields.forEach((f, i) => {
    const allowed = allowedValues(f, ctx);
    if (!allowed || f.type !== "enum") return;
    const list = allowed.map((a) => valueLabel(f, a, opts.label).replace(/[",]/g, " "));
    const formula = `"${list.join(",")}"`;
    // Excel limits a list typed into the validation to 255 characters.
    if (formula.length > 255) return;
    const col = ws.getColumn(i + 1).letter;
    // One validation over the column's first thousand data rows, without creating those rows.
    (ws as unknown as { dataValidations: { add: (range: string, v: ExcelJS.DataValidation) => void } }).dataValidations.add(`${col}3:${col}1000`, { type: "list", allowBlank: true, formulae: [formula] });
  });
  return Buffer.from(await wb.xlsx.writeBuffer());
}
