import { type LabelOverrides, resolveLabel, type VerticalKey } from "@pmis/shared";
import { and, eq } from "drizzle-orm";
import { projects, tenants } from "../db/schema";
import type { Db } from "./db.module";

type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];

/** Labels for text the API writes on a project's behalf (task titles), with the project's and tenant's overrides (ADR 0003). */
export async function projectLabels(db: Db | Tx, tenantId: string, projectId: string) {
  const [project] = await db
    .select({ name: projects.name, vertical: projects.vertical, labelOverrides: projects.labelOverrides })
    .from(projects)
    .where(and(eq(projects.id, projectId), eq(projects.tenantId, tenantId)));
  const [tenant] = await db.select({ labelOverrides: tenants.labelOverrides }).from(tenants).where(eq(tenants.id, tenantId));
  const ctx = { vertical: project!.vertical as VerticalKey, tenant: tenant!.labelOverrides as LabelOverrides, project: project!.labelOverrides as LabelOverrides };
  return { projectName: project!.name, label: (key: string, form: "one" | "many" = "one") => resolveLabel(key, ctx, form) };
}

/** Labels for text the API writes for the whole tenant (files of tenant records), with the tenant's overrides (ADR 0003). */
export async function tenantLabels(db: Db | Tx, tenantId: string) {
  const [tenant] = await db.select({ code: tenants.code, labelOverrides: tenants.labelOverrides }).from(tenants).where(eq(tenants.id, tenantId));
  const ctx = { tenant: tenant!.labelOverrides as LabelOverrides };
  return { tenantCode: tenant!.code, label: (key: string, form: "one" | "many" = "one") => resolveLabel(key, ctx, form) };
}
