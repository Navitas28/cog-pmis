import { type Type } from "@nestjs/common";
import { MODULE_METADATA, METHOD_METADATA, PATH_METADATA } from "@nestjs/common/constants";
import { RequestMethod } from "@nestjs/common/enums/request-method.enum";
import { type RedactionSpec, SENSITIVE_FIELDS } from "@pmis/shared";
import path from "node:path";
import ts from "typescript";
import { describe, expect, it } from "vitest";
import { AppModule } from "../src/app.module";
import { REDACT } from "../src/common/redact";

/**
 * Field visibility cannot leak silently (ADR 0019). Every route of every controller is found through Nest's metadata;
 * the TypeScript checker reads what each handler returns. Any property on the way whose name the sensitivity registry
 * tags must be covered by the route's @Redact declaration (the property, or an object or array it sits in, is a tagged
 * field of the entity declared at that path), or be listed below as reviewed. A response typed `any` cannot be
 * checked, so it must be reviewed too.
 *
 * The check goes by field names, so it cannot see money in untyped cells (the sample rows of an import analysis are
 * blanked by the import engine for that reason) or in files (Excel and PDF follow the registry where they are built).
 */

/** Money-named paths reviewed as not money, or as untyped data reviewed by hand, per route ("Controller.method"). */
const REVIEWED: Record<string, Record<string, string>> = {
  "ImportsController.rows": { total: "count of rows in the batch" },
  "ProjectHomeController.get": { "setup.total": "count of setup steps" },
  "SnagsController.list": { "summary.total": "count of snags" },
  "DesignController.overview": { "counts.approved": "count of design files", "counts.rejected": "count of design files" },
  "DesignController.freeze": { "counts.approved": "count of design files", "counts.rejected": "count of design files" },
  "DesignController.reopen": { "counts.approved": "count of design files", "counts.rejected": "count of design files" },
  "HealthController.check": { "database.pool.total": "count of pooled database connections" },
  "PeriodsController.get": { "rows[].achieved": "quantity achieved in the period; its value is not returned per row" },
  "ObservationsController.sample": { received: "count of sample observations received" },
  "SpatialController.get": { "site:any": "GeoJSON site boundary", "alignment.geometry:any": "GeoJSON alignment line" },
  "SpatialController.site": { "site:any": "GeoJSON site boundary", "alignment.geometry:any": "GeoJSON alignment line" },
  "SpatialController.alignment": { "site:any": "GeoJSON site boundary", "alignment.geometry:any": "GeoJSON alignment line" },
  "ProgressController.linear": { "alignment.geometry:any": "GeoJSON alignment line" },
  "SpaceTimelineController.get": { "frames[].lanes[].planned": "chainage ranges planned done by the frame date, not money" },
  "StatutoryController.list": { "[].documents.rejected": "count of rejected documents" },
  "StatutoryController.create": { "documents.rejected": "count of rejected documents" },
  "StatutoryController.update": { "documents.rejected": "count of rejected documents" },
};

const MONEY_FIELDS = new Set(Object.values(SENSITIVE_FIELDS).flatMap((f) => Object.keys(f)));
const HTTP: Record<number, string> = { [RequestMethod.GET]: "GET", [RequestMethod.POST]: "POST", [RequestMethod.PUT]: "PUT", [RequestMethod.PATCH]: "PATCH", [RequestMethod.DELETE]: "DELETE" };

interface Route {
  id: string;
  http: string;
  spec: RedactionSpec | undefined;
}

/** Every route of the app, from the module tree's controller metadata. */
function routes(): Route[] {
  const controllers = new Set<Type>();
  const seen = new Set<unknown>();
  const visit = (m: unknown) => {
    if (!m || seen.has(m)) return;
    seen.add(m);
    const mod = (typeof m === "object" && "module" in (m as object) ? (m as { module: Type }).module : m) as Type;
    for (const c of (Reflect.getMetadata(MODULE_METADATA.CONTROLLERS, mod) as Type[] | undefined) ?? []) controllers.add(c);
    const dyn = typeof m === "object" ? ((m as { imports?: unknown[] }).imports ?? []) : [];
    for (const i of [...((Reflect.getMetadata(MODULE_METADATA.IMPORTS, mod) as unknown[] | undefined) ?? []), ...dyn]) visit(i);
  };
  visit(AppModule);
  const out: Route[] = [];
  for (const c of controllers) {
    const base = String(Reflect.getMetadata(PATH_METADATA, c) ?? "");
    for (const name of Object.getOwnPropertyNames(c.prototype)) {
      const handler = c.prototype[name] as unknown;
      if (name === "constructor" || typeof handler !== "function") continue;
      const method = Reflect.getMetadata(METHOD_METADATA, handler) as number | undefined;
      if (method === undefined) continue;
      const sub = String(Reflect.getMetadata(PATH_METADATA, handler) ?? "");
      out.push({
        id: `${c.name}.${name}`,
        http: `${HTTP[method]} /${[base, sub].filter((p) => p && p !== "/").join("/")}`,
        spec: (Reflect.getMetadata(REDACT, handler) ?? Reflect.getMetadata(REDACT, c)) as RedactionSpec | undefined,
      });
    }
  }
  return out;
}

/** Money-named property paths in each handler's return type ("Controller.method"), in redaction path syntax. */
function moneyPathsByHandler(): Map<string, { money: string[]; all: Set<string> }> {
  const root = path.resolve(__dirname, "..");
  const cfg = ts.getParsedCommandLineOfConfigFile(path.join(root, "tsconfig.json"), {}, { ...ts.sys, onUnRecoverableConfigFileDiagnostic: () => {} });
  if (!cfg) throw new Error("Cannot read apps/api/tsconfig.json");
  const program = ts.createProgram(cfg.fileNames, cfg.options);
  const checker = program.getTypeChecker();
  const opaque = new Set(["Date", "Buffer", "Uint8Array", "StreamableFile"]);

  const walk = (type: ts.Type, p: string, money: Set<string>, all: Set<string>, stack: ts.Type[]) => {
    // Deep enough for every response; recursive types (JSON values) stop here.
    if (stack.length > 12 || stack.includes(type)) return;
    const next = [...stack, type];
    if (type.isUnion() || type.isIntersection()) return type.types.forEach((t) => walk(t, p, money, all, next));
    if (type.flags & ts.TypeFlags.Any) return void money.add(`${p}:any`);
    if (checker.isArrayType(type) || checker.isTupleType(type)) {
      const el = checker.getIndexTypeOfType(type, ts.IndexKind.Number);
      all.add(`${p}[]`);
      return el && walk(el, `${p}[]`, money, all, next);
    }
    if (!(type.flags & ts.TypeFlags.Object)) return;
    if (opaque.has(type.getSymbol()?.getName() ?? "")) return;
    for (const prop of checker.getPropertiesOfType(type)) {
      const decl = prop.valueDeclaration ?? prop.declarations?.[0];
      const t = decl ? checker.getTypeOfSymbolAtLocation(prop, decl) : checker.getTypeOfSymbol(prop);
      if (t.getCallSignatures().length) continue;
      const here = p ? `${p}.${prop.getName()}` : prop.getName();
      all.add(here);
      if (MONEY_FIELDS.has(prop.getName())) money.add(here);
      walk(t, here, money, all, next);
    }
    const index = checker.getIndexTypeOfType(type, ts.IndexKind.String);
    if (index) walk(index, `${p}{}`, money, all, next);
  };

  const out = new Map<string, { money: string[]; all: Set<string> }>();
  for (const sf of program.getSourceFiles()) {
    if (sf.isDeclarationFile || !path.resolve(sf.fileName).startsWith(path.join(root, "src"))) continue;
    ts.forEachChild(sf, (node) => {
      if (!ts.isClassDeclaration(node) || !node.name) return;
      const isController = (ts.getDecorators(node) ?? []).some((d) => ts.isCallExpression(d.expression) && d.expression.expression.getText() === "Controller");
      if (!isController) return;
      for (const m of node.members) {
        if (!ts.isMethodDeclaration(m) || !ts.isIdentifier(m.name)) continue;
        const sig = checker.getSignatureFromDeclaration(m);
        if (!sig) continue;
        const ret = checker.getReturnTypeOfSignature(sig);
        const money = new Set<string>();
        const all = new Set<string>([""]);
        walk(checker.getAwaitedType(ret) ?? ret, "", money, all, []);
        out.set(`${node.name.text}.${m.name.text}`, { money: [...money], all });
      }
    });
  }
  return out;
}

const join = (base: string, field: string) => (base ? `${base}.${field}` : field);

/** A money path is covered when it is, or sits inside, a field the spec's entity at some path tags. */
function covered(moneyPath: string, spec: RedactionSpec | undefined): boolean {
  return Object.entries(spec ?? {}).some(([base, entity]) =>
    Object.keys(SENSITIVE_FIELDS[entity]).some((field) => {
      const tagged = join(base, field);
      return moneyPath === tagged || moneyPath.startsWith(`${tagged}.`) || moneyPath.startsWith(`${tagged}[]`);
    }),
  );
}

describe("redaction coverage", () => {
  const all = routes();
  const types = moneyPathsByHandler();

  it("finds every route and its return type", () => {
    expect(all.length).toBeGreaterThan(100);
    expect(all.filter((r) => !types.has(r.id)).map((r) => r.id)).toEqual([]);
  });

  it("redacts every money field a route can return, or lists it as reviewed", () => {
    const leaks: string[] = [];
    for (const r of all) {
      for (const p of types.get(r.id)!.money) {
        if (covered(p, r.spec) || REVIEWED[r.id]?.[p]) continue;
        leaks.push(`${r.http} (${r.id}): ${p}`);
      }
    }
    expect(leaks).toEqual([]);
  });

  it("declares redaction paths that exist in the response, and keeps the reviewed list current", () => {
    const stale: string[] = [];
    for (const r of all) {
      const t = types.get(r.id)!;
      for (const base of Object.keys(r.spec ?? {})) if (!t.all.has(base)) stale.push(`${r.id}: @Redact path "${base}" is not in the response`);
      for (const p of Object.keys(REVIEWED[r.id] ?? {})) if (!t.money.includes(p)) stale.push(`${r.id}: reviewed path "${p}" is not in the response any more`);
    }
    for (const id of Object.keys(REVIEWED)) if (!all.some((r) => r.id === id)) stale.push(`${id}: reviewed route does not exist`);
    expect(stale).toEqual([]);
  });

  it("would catch a route that returns money without @Redact", () => {
    expect(covered("snapshots[].rate", undefined)).toBe(false);
    expect(covered("snapshots[].rate", { "snapshots[]": "period_row" })).toBe(true);
    expect(covered("[].rate", { "[]": "boq_item" })).toBe(true);
    expect(covered("rate", { "": "boq_item" })).toBe(true);
    expect(covered("bills[].retentionReleases[].amount", { "bills[]": "bill" })).toBe(true);
    expect(covered("rows[].rate", { "rows[]": "contract_values" })).toBe(false);
  });
});
