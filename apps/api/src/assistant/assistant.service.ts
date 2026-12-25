import { randomUUID } from "node:crypto";
import { HttpException, Injectable, Logger } from "@nestjs/common";
import { type AssistantAction, type AssistantInput, type AssistantModels, type AssistantRecord, type AssistantReply, assistantReplyText } from "@pmis/shared";
import { and, eq } from "drizzle-orm";
import { DEFAULT_TIMEZONE, todayIn } from "../common/dates";
import { type Db, InjectDb } from "../common/db.module";
import { projectLabels, tenantLabels } from "../common/labels";
import type { RequestContext } from "../common/request-context";
import { identities, projects } from "../db/schema";
import { ProjectsController } from "../projects/projects.controller";
import { answerQuestion, emptyTrace, type PlanCache, type Progress, type Trace } from "./core/engine";
import { AssistantError } from "./core/pack";
import { EndpointReader } from "./endpoint-reader";
import { Llm } from "./llm/llm";
import type { PmisContext } from "./packs/pmis/operations";
import { pmisPack } from "./packs/pmis/pack";

/**
 * Questions kept in memory. The assistant only ever reads the database (ADR 0044), so its history is not a table.
 * shortcut: lost on a restart and separate per API process, give it a table when conversations must be kept or a second process runs.
 */
const HISTORY_MAX = 1000;
const PLANS_MAX = 1000;
/** Model tokens a person may use in 24 hours, so one account cannot run up the bill. ASSISTANT_DAILY_TOKEN_BUDGET changes it. */
const DEFAULT_DAILY_TOKENS = 500_000;

const tokensOf = (trace: Trace) => trace.calls.reduce((n, c) => n + c.promptTokens + c.outputTokens + c.thinkingTokens, 0);

/** Cortex Analyst (ADR 0044): answers a question as the person asking it, and remembers what was asked and what it took. Never writes to the database. */
@Injectable()
export class AssistantService {
  private readonly log = new Logger(AssistantService.name);
  private readonly history: { tenantId: string; identityId: string | null; record: AssistantRecord }[] = [];

  private readonly plans = new Map<string, string>();

  constructor(
    @InjectDb() private readonly db: Db,
    private readonly reader: EndpointReader,
    private readonly llm: Llm,
  ) {}

  /** The answer, or words fit for the person about why there is none. The real reason of a failure goes to the log only. */
  async ask(caller: RequestContext, input: AssistantInput, progress: Progress): Promise<{ reply: AssistantReply } | { error: string }> {
    const started = Date.now();
    const trace = emptyTrace();
    const llm: Llm = {
      configured: this.llm.configured,
      models: this.llm.models,
      // Checked at the model, so known questions stay free of it.
      generate: async (r) => {
        this.checkBudget(caller, trace);
        return this.llm.generate(r);
      },
    };
    try {
      const ctx = await this.context(caller, input.projectId);
      const reply = await answerQuestion({
        pack: pmisPack,
        llm,
        ctx,
        plans: this.plansFor(ctx),
        input,
        progress,
        trace,
        onError: (op, e) => this.log.error(`Assistant read ${op} failed`, e instanceof Error ? e.stack : String(e)),
      });
      await this.record(caller, input, reply.action, assistantReplyText(reply), trace, reply.unverified, started);
      return { reply };
    } catch (e) {
      const stopped = !!progress.signal?.aborted;
      const told = e instanceof AssistantError || (e instanceof HttpException && e.getStatus() < 500);
      if (!stopped && !told) this.log.error("Assistant question failed", e instanceof Error ? e.stack : String(e));
      const error = stopped ? "Stopped." : told ? (e as Error).message : "The assistant could not answer just now. Please try again in a few minutes.";
      await this.record(caller, input, "error", error, trace, [], started);
      return { error };
    }
  }

  /** The models a person can choose between. */
  models(): AssistantModels {
    return this.llm.configured ? this.llm.models : null;
  }

  /** Questions asked since the API started, newest first: a person's own, and for an admin the whole company's (they see every record already). */
  questions(caller: RequestContext): AssistantRecord[] {
    const all = caller.access.role.key === "admin";
    return this.history.filter((q) => q.tenantId === caller.tenantId && (all || q.identityId === caller.identityId)).map((q) => q.record);
  }

  private async context(caller: RequestContext, projectId?: string): Promise<PmisContext> {
    const list = this.reader.allowed(caller, ProjectsController, "list") ? await this.reader.read(caller, ProjectsController, "list") : [];
    const visible = list.map(({ id, code, name }) => ({ id, code, name }));
    // Only a project this person can open counts as the one on screen, whatever the browser says.
    const project = visible.find((p) => p.id === projectId) ?? null;
    const [{ label }, [site]] = await Promise.all([
      project ? projectLabels(this.db, caller.tenantId, project.id) : tenantLabels(this.db, caller.tenantId),
      project ? this.db.select({ timezone: projects.timezone }).from(projects).where(and(eq(projects.id, project.id), eq(projects.tenantId, caller.tenantId))) : [],
    ]);
    return { caller, reader: this.reader, label, today: todayIn(site?.timezone ?? DEFAULT_TIMEZONE), projects: visible, project };
  }

  /** A plan can name projects and days, so it is kept for the same rights, projects and day only. */
  private plansFor({ caller, today, projects: visible, project }: PmisContext): PlanCache {
    const key = (question: string) => JSON.stringify([caller.tenantId, caller.access.role.key, caller.access.permissions, caller.access.fields, today, project?.id, visible.map((p) => p.id), question.toLowerCase()]);
    return {
      get: (q) => this.plans.get(key(q)),
      set: (q, reply) => {
        if (this.plans.size >= PLANS_MAX) this.plans.clear();
        this.plans.set(key(q), reply);
      },
    };
  }

  private checkBudget(caller: RequestContext, trace: Trace) {
    const budget = Number(process.env.ASSISTANT_DAILY_TOKEN_BUDGET) || DEFAULT_DAILY_TOKENS;
    const since = new Date(Date.now() - 24 * 3_600_000).toISOString();
    const used = this.history.filter((q) => q.tenantId === caller.tenantId && q.identityId === caller.identityId && q.record.askedAt >= since).reduce((n, q) => n + q.record.tokens, tokensOf(trace));
    if (used >= budget) throw new AssistantError("You have used today's share of the assistant. The suggested questions still work, and the rest opens again within 24 hours.");
  }

  private async record(caller: RequestContext, input: AssistantInput, action: AssistantAction, answer: string, trace: Trace, unverified: string[], started: number) {
    const record: AssistantRecord = {
      id: randomUUID(), askedAt: new Date(started).toISOString(), askedBy: await this.nameOf(caller), question: input.message, action, answer, ...trace, unverified, tokens: tokensOf(trace), ms: Date.now() - started,
    };
    this.history.unshift({ tenantId: caller.tenantId, identityId: caller.identityId, record });
    this.history.length = Math.min(this.history.length, HISTORY_MAX);
  }

  /** The name is only for the history, so failing to read it must not cost the person their answer. */
  private async nameOf(caller: RequestContext): Promise<string | null> {
    try {
      const [person] = await this.db.select({ name: identities.name }).from(identities).where(and(eq(identities.id, caller.identityId!), eq(identities.homeTenantId, caller.tenantId)));
      return person?.name ?? null;
    } catch {
      return null;
    }
  }
}
