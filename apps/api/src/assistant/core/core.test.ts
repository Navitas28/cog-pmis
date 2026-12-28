import type { AssistantInput } from "@pmis/shared";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { type Llm, type LlmRequest } from "../llm/llm";
import { answerQuestion, emptyTrace, messageStreamer, parseReply } from "./engine";
import { AssistantError, type Operation, type Pack } from "./pack";
import type { OpResult, Row } from "./pack";
import { applyShape, mentions, type Shape } from "./shape";
import { resultsForModel, tablesOf, unmatchedFigures, validatePlan } from "./plan";

type Ctx = { role: string };
const read = (over: Partial<Operation<Ctx>> = {}): Operation<Ctx> => ({
  describe: "{n?}",
  columns: ["a", "v"],
  schema: z.strictObject({ n: z.number().optional(), table: z.boolean().optional() }),
  allowed: () => true,
  run: async () => ({ title: "Things", rows: [{ a: "one", v: 12345678 }], columns: { a: "A", v: "V" }, canExport: true }),
  ...over,
});
const pack: Pack<Ctx> = {
  operations: { things: read(), secret: read({ allowed: (c) => c.role === "admin" }), broken: read({ run: async () => { throw new Error("password=hunter2"); } }), told: read({ run: async () => { throw new AssistantError("Name the project"); } }) },
  known: (ctx, q) => (q === "known" ? { id: "k", steps: [{ op: "things", args: { table: true } }], say: ([r]) => `${r!.rows.length} thing`, ctx } : q === "hidden" ? { id: "h", steps: [{ op: "secret", args: {} }], say: () => "never", ctx } : null),
  prompt: () => ({ text: "SYSTEM", used: ["Section"] }),
};

/** A model that gives these replies in turn and keeps what it was asked. */
function scripted(...replies: object[]) {
  const asked: LlmRequest[] = [];
  const llm: Llm = {
    configured: true,
    generate: async (r) => {
      asked.push({ ...r, turns: [...r.turns] });
      const text = JSON.stringify(replies.shift());
      for (const c of text) r.onChunk(c);
      return text;
    },
  };
  return { llm, asked };
}
const plan = (...steps: object[]) => ({ action: "query", message: "", questions: [], plan_json: JSON.stringify({ steps }) });
const answer = (message: string) => ({ action: "answer", message, questions: [] });

async function ask(llm: Llm, message = "a question", ctx: Ctx = { role: "viewer" }, history: AssistantInput["history"] = []) {
  const said: string[] = [];
  const logged: unknown[] = [];
  const trace = emptyTrace();
  const reply = await answerQuestion({ pack, llm, ctx, input: { message, history }, progress: { stage: () => {}, chunk: (t) => said.push(t) }, trace, onError: (_, e) => logged.push(e) });
  return { reply, trace, said: said.join(""), logged };
}

describe("a plan", () => {
  const check = (steps: unknown, role = "viewer") => validatePlan(pack, { role }, typeof steps === "string" ? steps : { steps });
  it("runs only operations that exist and this person may use, with their own arguments", () => {
    expect(check([{ op: "things", args: { n: 1 } }])).toMatchObject({ ok: true });
    expect(check([{ op: "secret" }])).toMatchObject({ ok: false, error: expect.stringContaining('unknown operation "secret"') });
    expect(check([{ op: "secret" }], "admin")).toMatchObject({ ok: true });
    for (const bad of [[], [{ op: "constructor" }], [{ op: "things", args: { sql: "drop table" } }], Array(5).fill({ op: "things" }), "not json"]) expect(check(bad)).toMatchObject({ ok: false });
  });
});

describe("shaping rows", () => {
  const rows: Row[] = [
    { site: "A", unit: "m3", qty: 10.1, due: "2026-12-20", plan: 12 },
    { site: "A", unit: "m3", qty: 0.2, due: null, plan: 0.1 },
    { site: "B", unit: "t", qty: null, due: "2026-12-30", plan: 5 },
    { site: "B", unit: "m3", qty: 9, due: "2027-01-02", plan: 5 },
  ];
  const run = (shape: Shape) => applyShape({ title: "T", rows, columns: { site: "Site", unit: "Unit", qty: "Quantity" }, canExport: true, facts: { all: 4 }, photos: rows.map((_, i) => ({ projectId: "p", id: String(i), caption: "" })) } as OpResult, shape);
  it("filters by value or by another column, and never counts what is not recorded", () => {
    expect(run({ where: [{ column: "due", op: "lte", value: "2026-12-31" }] }).rows).toEqual([rows[0], rows[2]]);
    expect(run({ where: [{ column: "qty", op: "gt", than: "plan" }] }).rows).toEqual([rows[1], rows[3]]);
    expect(run({ where: [{ column: "qty", op: "ne", value: 9 }] }).rows).toEqual([rows[0], rows[1]]);
    expect(run({ where: [{ column: "qty", op: "empty" }] }).rows).toEqual([rows[2]]);
  });
  it("totals exactly, groups, sorts and cuts, with the photos following their rows", () => {
    expect(run({ group_by: ["site"], sum: ["qty"], sort: { column: "qty", desc: true } })).toMatchObject({ rows: [{ site: "A", count: 2, qty: 10.3 }, { site: "B", count: 2, qty: 9 }], columns: { site: "Site", qty: "Quantity", count: "Count" } });
    expect(run({ sum: ["qty"], top: 1 }).facts).toEqual({ rows_matched: 4, sums: { qty: { total: 19.3, rows_without_value: 1 } }, before_filter: { all: 4 } });
    const top = run({ sort: { column: "qty", desc: true }, top: 2 });
    expect([top.rows, top.photos!.map((p) => p.id)]).toEqual([[rows[0], rows[3]], ["0", "3"]]);
  });
  it("refuses a column that is not there, in words the model can correct", () => {
    const check = (shape: object) => validatePlan(pack, { role: "viewer" }, { steps: [{ op: "things", ...shape }] });
    expect(check({ sort: { column: "v" }, top: 3 })).toMatchObject({ ok: true, steps: [{ shape: { sort: { column: "v", desc: false }, top: 3 } }] });
    expect(check({ where: [{ column: "price", op: "gt", value: 1 }] })).toEqual({ ok: false, error: "things has no column price; it has: a, v" });
    expect(check({ group_by: ["a"], sort: { column: "count" } })).toMatchObject({ ok: true });
    expect(check({ where: [{ column: "a", op: "drop table" }] })).toMatchObject({ ok: false });
  });
  it("finds a place by its names, not by numbers that begin alike", () => {
    const at = "M25 Concrete | Tower A > Floor 5 > Flat 501";
    for (const s of ["Tower A, floor 5", "concrete floor 5", "flats", "Floor 5 of Tower A".replace(" of", ",")]) expect(mentions(at, s), s).toBe(true);
    for (const s of ["Tower B", "Floor 50", "Floor 50, Tower A", "steel floor 5"]) expect(mentions(at, s), s).toBe(false);
    expect([mentions("Tower A > Floor 50", "floor 5"), mentions("टावर अ", "टावर"), mentions("Tower A", "टावर")]).toEqual([false, true, false]);
  });
});

describe("answering", () => {
  it("shows only the questions when it asks back, and never says that it failed", async () => {
    const questions = [{ question: "Which one?", options: ["A", "B"] }];
    for (const [said, shown] of [["", ""], ["Which one? A or B", ""], ["There are two of that name.", "There are two of that name."]]) {
      const { llm } = scripted({ action: "clarify", message: said, questions });
      expect((await ask(llm)).reply).toMatchObject({ action: "clarify", message: shown, questions });
    }
  });

  it("answers a known question without the model", async () => {
    const { llm, asked } = scripted();
    const { reply, trace } = await ask(llm, "known");
    expect(reply).toMatchObject({ action: "answer", message: "1 thing", tables: [{ title: "Things", columns: ["A", "V"], rows: [["one", 12345678]] }] });
    expect([trace.intent, asked.length]).toEqual(["k", 0]);
    const later = await ask(llm, "known", undefined, [{ role: "user", text: "before" }]);
    expect([later.trace.intent, asked.length]).toEqual(["k", 0]);
  });

  it("plans on the fast model, reads, explains on the strong one and streams only the answer", async () => {
    const { llm, asked } = scripted(plan({ op: "things", args: {} }), answer("It is 1.23 Cr."));
    const { reply, trace, said } = await ask(llm);
    expect(asked.map((a) => a.tier)).toEqual(["fast", "strong"]);
    expect(asked[1]!.turns.at(-1)!.text).toContain("12345678");
    expect(said).toBe("It is 1.23 Cr.");
    expect(reply.unverified).toEqual([]);
    expect(trace.steps).toMatchObject([{ op: "things", ok: true, rows: 1 }]);
  });

  it("points out a figure that only an earlier answer gave, not one the person said", async () => {
    const { llm } = scripted(answer("Still 8,400 tonnes, and the 2,500 you mentioned."));
    const { reply } = await ask(llm, "and now?", undefined, [{ role: "user", text: "we ordered 2,500 tonnes" }, { role: "model", text: "8,400 tonnes are on site." }]);
    expect(reply.unverified).toEqual(["8,400"]);
  });

  it("reads out a plain look-up on the fast model, and plans the same question once", async () => {
    const { llm, asked } = scripted({ ...plan({ op: "things" }), deep: false }, answer("One."), answer("One."));
    const kept = new Map<string, string>();
    const again = () => answerQuestion({ pack, llm, ctx: { role: "viewer" }, input: { message: "q", history: [] }, progress: { stage: () => {}, chunk: () => {} }, trace: emptyTrace(), onError: () => {}, plans: kept as never });
    await again();
    expect(asked.map((a) => [a.tier, a.quick])).toEqual([["fast", true], ["fast", true]]);
    expect((await again()).message).toBe("One.");
    expect(asked).toHaveLength(3);
  });

  it("refuses at once what the role does not show, without a model", async () => {
    const { llm, asked } = scripted();
    expect((await ask(llm, "hidden")).reply).toMatchObject({ action: "refuse", message: expect.stringContaining("role") });
    expect(asked).toHaveLength(0);
  });

  it("uses one model for the whole question when the person chose it", async () => {
    const { llm, asked } = scripted(plan({ op: "things" }), answer("Done."));
    await answerQuestion({ pack, llm, ctx: { role: "viewer" }, input: { message: "q", history: [], model: "gemini-helium" }, progress: { stage: () => {}, chunk: () => {} }, trace: emptyTrace(), onError: () => {} });
    expect(asked.map((a) => [a.model, a.quick])).toEqual([["gemini-helium", false], ["gemini-helium", false]]);
  });

  it("tells the model why a read failed only in words fit for the person", async () => {
    const { llm, asked } = scripted(plan({ op: "broken" }, { op: "told" }), answer("Could not check."));
    const { logged } = await ask(llm);
    const seen = asked[1]!.turns.at(-1)!.text;
    expect(seen).toContain("Name the project");
    expect(seen).not.toContain("hunter2");
    expect(logged).toHaveLength(1);
  });

  it("stops a model that keeps asking for data", async () => {
    const more = plan({ op: "things" });
    const { llm, asked } = scripted(more, more, more, more, more);
    const { reply } = await ask(llm);
    expect(asked).toHaveLength(4);
    expect(reply).toMatchObject({ action: "answer", message: expect.stringContaining("could not work out") });
  });

  it("says it is not set up without a model, but still answers known questions", async () => {
    const off: Llm = { configured: false, generate: async () => { throw new Error("never"); } };
    await expect(ask(off)).rejects.toThrow(AssistantError);
    expect((await ask(off, "known")).reply.message).toBe("1 thing");
  });
});

describe("the reply of the model", () => {
  it("is streamed without half an escape, and never while it is a plan", () => {
    const run = (text: string) => {
      const out: string[] = [];
      const push = messageStreamer((t) => out.push(t));
      for (const c of text) push(c);
      return out.join("");
    };
    const message = 'A "quote", a\nline, ₹ and \\ end';
    expect(run(JSON.stringify(answer(message)).replace("₹", "\\u20b9"))).toBe(message);
    expect(run(JSON.stringify({ ...plan({ op: "x" }), message: "hidden" }))).toBe("");
  });
  it("is kept when it is cut off or not JSON", () => {
    expect(parseReply('{"action":"answer","message":"Half an ans').message).toBe("Half an ans");
    expect(parseReply("Plain words").message).toBe("Plain words");
  });
});

describe("figures", () => {
  it("are flagged only when large and not in the records", () => {
    const evidence = '{"value":458031314.99,"n":1200}';
    expect(unmatchedFigures("₹45.80 Cr, 4,580.31 lakh, 1,200 m3, 45.7%, 30 days, 12 items", evidence)).toEqual([]);
    expect(unmatchedFigures("₹99.10 Cr and 5400 m3", evidence)).toEqual(["99.10 Cr", "5400"]);
  });
});

it("shows a long result as a table and gives the model its first rows", () => {
  const rows = Array.from({ length: 400 }, (_, i) => ({ a: `row ${i}` }));
  const outcome = { op: "things", args: {}, ok: true, rows: 400, ms: 1, result: { title: "T", rows, columns: { a: "A" }, canExport: false } };
  expect(tablesOf([outcome])).toMatchObject([{ canExport: false, rows: { length: 400 } }]);
  expect(JSON.parse(resultsForModel([outcome]))[0]).toMatchObject({ total_rows: 400, rows_shown: 30 });
});
