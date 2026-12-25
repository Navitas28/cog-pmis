import { HttpException } from "@nestjs/common";
import type { AssistantTable } from "@pmis/shared";
import { z } from "zod";
import { AssistantError, type Operation, type Outcome, type Pack, type Step } from "./pack";
import { applyShape, shapeFields, unknownColumns } from "./shape";

export const MAX_STEPS = 4;
/** Rows of a result the model reads. More than this and the browser gets the whole table. */
export const MODEL_ROWS = 30;
const MAX_RESULT_CHARS = 16_000;

const planShape = z.object({ steps: z.array(z.object({ op: z.string(), args: z.record(z.string(), z.unknown()).default({}), ...shapeFields })).min(1).max(MAX_STEPS) });

/** Checks a plan written by the model (or an intent) against the operations this person may use. Nothing else is ever run. */
export function validatePlan<C>(pack: Pack<C>, ctx: C, plan: unknown): { ok: true; steps: Step[] } | { ok: false; error: string } {
  let json = plan;
  if (typeof plan === "string") {
    try {
      json = JSON.parse(plan);
    } catch {
      return { ok: false, error: "plan_json is not valid JSON" };
    }
  }
  const parsed = planShape.safeParse(json);
  if (!parsed.success) return { ok: false, error: `a plan needs 1 to ${MAX_STEPS} steps shaped {op, args}: ${parsed.error.issues.slice(0, 3).map((i) => `${i.path.join(".")} ${i.message}`).join("; ")}` };
  const allowed = operationsFor(pack, ctx);
  const steps: Step[] = [];
  for (const s of parsed.data.steps) {
    const op = Object.hasOwn(allowed, s.op) ? allowed[s.op] : undefined;
    if (!op) return { ok: false, error: `unknown operation "${s.op}"; allowed: ${Object.keys(allowed).join(", ")}` };
    const args = op.schema.safeParse(s.args);
    if (!args.success) return { ok: false, error: `${s.op}: ${args.error.issues.map((i) => `${i.path.join(".") || "args"} ${i.message}`).join("; ")}` };
    const { op: name, args: _, ...shape } = s;
    const unknown = unknownColumns(shape, op.columns);
    if (unknown.length) return { ok: false, error: `${name} has no column ${unknown.join(", ")}; it has: ${op.columns.join(", ")}` };
    steps.push({ op: name, args: args.data as Step["args"], ...(Object.keys(shape).length ? { shape } : {}) });
  }
  return { ok: true, steps };
}

export const operationsFor = <C>(pack: Pack<C>, ctx: C): Record<string, Operation<C>> =>
  Object.fromEntries(Object.entries(pack.operations).filter(([, op]) => op.allowed(ctx)));

/** Runs the steps together. One that fails does not stop the others: the answer says what could not be checked. */
export function runPlan<C>(pack: Pack<C>, ctx: C, steps: Step[], onError: (op: string, e: unknown) => void): Promise<Outcome[]> {
  return Promise.all(
    steps.map(async ({ shape, ...step }): Promise<Outcome> => {
      const s = { op: step.op, args: { ...step.args, ...shape } };
      const started = Date.now();
      try {
        const read = await pack.operations[step.op]!.run(ctx, step.args as never);
        const result = shape ? applyShape(read, shape) : read;
        return { ...s, ok: true, result, rows: result.rows.length, ms: Date.now() - started };
      } catch (e) {
        // What the API would tell the person on the screen itself is fit to say here; anything else is only logged.
        const told = e instanceof AssistantError || (e instanceof HttpException && e.getStatus() < 500);
        if (!told) onError(s.op, e);
        return { ...s, ok: false, error: told ? (e as Error).message : "this could not be read just now", rows: 0, ms: Date.now() - started };
      }
    }),
  );
}

/** What the model reads: compact JSON, cut down until it fits. */
export function resultsForModel(outcomes: Outcome[]): string {
  const text = (keep: number) =>
    JSON.stringify(
      outcomes.map((o) =>
        o.result
          ? { op: o.op, args: o.args, ok: true, total_rows: o.rows, rows_shown: Math.min(keep, o.rows), facts: o.result.facts, rows: o.result.rows.slice(0, keep) }
          : { op: o.op, args: o.args, ok: false, error: o.error },
      ),
    );
  let keep = MODEL_ROWS;
  let out = text(keep);
  while (out.length > MAX_RESULT_CHARS && keep > 3) out = text((keep = Math.floor(keep / 2)));
  return out;
}

/** The results worth a table on screen: asked for as a list, or longer than the model read. */
export function tablesOf(outcomes: Outcome[]): AssistantTable[] {
  return outcomes.flatMap((o) => {
    const r = o.result;
    if (!r?.rows.length || !((o.args as Step["args"]).table === true || r.rows.length > MODEL_ROWS)) return [];
    const keys = Object.keys(r.columns);
    return [{ title: r.title, columns: keys.map((k) => r.columns[k]!), rows: r.rows.map((row) => keys.map((k) => row[k] ?? null)), canExport: r.canExport }];
  });
}

const SCALES: Record<string, number> = { cr: 1e7, crore: 1e7, crores: 1e7, lakh: 1e5, lakhs: 1e5, l: 1e5 };
const NUMBER = /(\d[\d,]*(?:\.\d+)?)(?:\s*(crores?|cr|lakhs?|l|%|points?|pts|days?|weeks?|months?|hours?)(?![a-z]))?/gi;

/**
 * Figures of 100 or more in an answer that are not in the evidence, allowing for rounding and for lakh and crore.
 * Percentages, durations and small numbers are left alone: the model works those out, and a warning on every answer
 * would be read by nobody.
 */
export function unmatchedFigures(answer: string, evidence: string): string[] {
  const known = (evidence.match(/\d[\d,]*(?:\.\d+)?/g) ?? []).map((n) => Number(n.replace(/,/g, "")));
  const out = new Set<string>();
  for (const [text, digits, unit] of answer.matchAll(NUMBER)) {
    const scale = unit ? SCALES[unit.toLowerCase()] : 1;
    if (!scale) continue;
    const plain = digits!.replace(/,/g, "").replace(/\.$/, "");
    const value = Number(plain) * scale;
    const tolerance = (0.5 / 10 ** (plain.split(".")[1]?.length ?? 0)) * scale + 1e-6;
    if (value >= 100 && !known.some((k) => Math.abs(k - value) <= tolerance)) out.add(text.trim());
  }
  return [...out].slice(0, 6);
}
