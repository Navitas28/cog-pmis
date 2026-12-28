import { ForbiddenException, Injectable, Logger, NotFoundException } from "@nestjs/common";
import {
  ADMIN_ROLE,
  ASSISTANT_HISTORY_MAX,
  ASSISTANT_MODELS,
  type Access,
  type AssistantAction,
  type AssistantConversation,
  type AssistantInput,
  type AssistantMessage,
  type AssistantModels,
  type AssistantRecord,
  type AssistantReply,
  type AssistantTurn,
  type AssistantUsage,
  assistantReplyText,
  assistantUsage,
} from "@pmis/shared";
import { and, asc, desc, eq, gt, sql } from "drizzle-orm";
import { DEFAULT_TIMEZONE, todayIn } from "../common/dates";
import { type Db, InjectDb } from "../common/db.module";
import { projectLabels, tenantLabels } from "../common/labels";
import type { RequestContext } from "../common/request-context";
import { assistantConversations, assistantQuestions, assistantTokenUse, identities, projects } from "../db/schema";
import { ProjectsController } from "../projects/projects.controller";
import { answerQuestion, emptyTrace, type PlanCache, type Progress, type Trace } from "./core/engine";
import { AssistantError, isTold } from "./core/pack";
import { EndpointReader } from "./endpoint-reader";
import { Llm } from "./llm/llm";
import type { PmisContext } from "./packs/pmis/operations";
import { pmisPack } from "./packs/pmis/pack";

const DAY_MS = 24 * 3_600_000;
const PLANS_MAX = 1000;
/** Model tokens a person may use in 24 hours, so one account cannot run up the bill. ASSISTANT_DAILY_TOKEN_BUDGET changes it. */
const DEFAULT_DAILY_TOKENS = 500_000;
/** Rows of a table kept with an answer: enough to open it again, not a copy of the records. */
export const TABLE_ROWS_KEPT = 500;
/** A turn sent to the model is cut to this, as an earlier answer only says what "it" and "those" are. */
const TURN_CHARS = 1500;
const LIST_MAX = 100;
const QUESTIONS_MAX = 200;
const USAGE_DAYS = 30;

const tokensOf = (trace: Trace) => trace.calls.reduce((n, c) => n + c.promptTokens + c.outputTokens + c.thinkingTokens, 0);

/** What a person could see when they asked: an answer is shown again only while they still can. */
export interface Seen {
  permissions: Access["permissions"];
  fields: Access["fields"];
  projects: string[];
}
/** True when `now` sees all that `then` did; more rights since hide nothing. */
export function stillSees(now: Seen, then: Seen): boolean {
  const actions = Object.entries(then.permissions) as [keyof Access["permissions"], string[]][];
  return (
    then.projects.every((p) => now.projects.includes(p)) &&
    then.fields.every((f) => now.fields.includes(f)) &&
    actions.every(([module, list]) => list.every((a) => (now.permissions[module] as string[] | undefined)?.includes(a)))
  );
}

const hiddenReply = (r: AssistantReply): AssistantReply => ({ ...r, message: "", questions: [], tables: [], photos: [], unverified: [] });

/**
 * Cortex Analyst (ADR 0044, 0045): answers a question as the person asking it, and keeps it in their conversation.
 * It writes only its own two tables, never a project record.
 */
@Injectable()
export class AssistantService {
  private readonly log = new Logger(AssistantService.name);
  /** Plans of repeated questions: they hold no figure and only save a model call, so memory is enough. */
  private readonly plans = new Map<string, string>();

  constructor(
    @InjectDb() private readonly db: Db,
    private readonly reader: EndpointReader,
    private readonly llm: Llm,
  ) {}

  /**
   * The answer, or words fit for the person about why there is none; `onConversation` is told the conversation as soon
   * as it is known. The real reason of a failure goes to the log only.
   */
  async ask(caller: RequestContext, input: AssistantInput, progress: Progress, onConversation: (id: string) => void = () => {}): Promise<{ reply: AssistantReply } | { error: string }> {
    const started = Date.now();
    const trace = emptyTrace();
    const llm: Llm = {
      configured: this.llm.configured,
      // Checked at the model, so known questions stay free of it.
      generate: async (r) => {
        await this.checkBudget(caller, trace);
        return this.llm.generate(r);
      },
    };
    let kept: { conversationId: string; seen: Seen } | null = null;
    try {
      const ctx = await this.context(caller, input.projectId);
      const seen: Seen = { permissions: caller.access.permissions, fields: caller.access.fields, projects: ctx.projects.map((p) => p.id) };
      const conversationId = await this.conversationFor(caller, input, ctx);
      if (conversationId) {
        kept = { conversationId, seen };
        onConversation(conversationId);
      }
      const history = conversationId && input.conversationId ? await this.turns(caller, conversationId, seen) : [];
      const reply = await answerQuestion({
        pack: pmisPack,
        llm,
        ctx,
        plans: this.plansFor(ctx),
        input: { ...input, history },
        progress,
        trace,
        onError: (op, e) => this.log.error(`Assistant read ${op} failed`, e instanceof Error ? e.stack : String(e)),
      });
      await this.spend(caller, trace, started);
      await this.keep(caller, kept, input, reply.action, assistantReplyText(reply), reply, trace, started);
      return { reply };
    } catch (e) {
      const stopped = !!progress.signal?.aborted;
      const told = isTold(e);
      if (!stopped && !told) this.log.error("Assistant question failed", e instanceof Error ? e.stack : String(e));
      const error = stopped ? "Stopped." : told ? (e as Error).message : "The assistant could not answer just now. Please try again in a few minutes.";
      await this.spend(caller, trace, started);
      await this.keep(caller, kept, input, "error", error, null, trace, started);
      return { error };
    }
  }

  /** The models a person can choose between. */
  models(): AssistantModels {
    return this.llm.configured ? ASSISTANT_MODELS : null;
  }

  /** The person's own conversations, the latest first. */
  async conversations(caller: RequestContext): Promise<AssistantConversation[]> {
    if (!caller.identityId) return [];
    const rows = await this.db
      .select()
      .from(assistantConversations)
      .where(and(eq(assistantConversations.tenantId, caller.tenantId), eq(assistantConversations.identityId, caller.identityId)))
      .orderBy(desc(assistantConversations.lastQuestionAt))
      .limit(LIST_MAX);
    return rows.map((c) => ({ id: c.id, title: c.title, projectId: c.projectId, createdAt: c.createdAt.toISOString(), lastQuestionAt: c.lastQuestionAt.toISOString() }));
  }

  /** One of the person's conversations with its messages; an answer they may no longer see is hidden. */
  async conversation(caller: RequestContext, id: string): Promise<{ conversation: AssistantConversation; messages: AssistantMessage[] }> {
    const conversation = await this.owned(caller, id);
    const asked = await this.db
      .select()
      .from(assistantQuestions)
      .where(and(eq(assistantQuestions.tenantId, caller.tenantId), eq(assistantQuestions.conversationId, id)))
      .orderBy(asc(assistantQuestions.askedAt));
    const now = await this.seenNow(caller);
    const messages = asked.flatMap((q): AssistantMessage[] => [
      { id: `${q.id}:q`, from: "user", text: q.question, answers: q.answers },
      q.reply ? { id: q.id, from: "bot", ...(stillSees(now, q.seen) ? { reply: q.reply, hidden: false } : { reply: hiddenReply(q.reply), hidden: true }) } : { id: q.id, from: "error", text: q.answer },
    ]);
    return { conversation, messages };
  }

  /** Deletes one of the person's conversations with all its questions. */
  async deleteConversation(caller: RequestContext, id: string): Promise<void> {
    await this.owned(caller, id);
    await this.db.delete(assistantConversations).where(and(eq(assistantConversations.id, id), eq(assistantConversations.tenantId, caller.tenantId), eq(assistantConversations.identityId, caller.identityId!)));
  }

  /** The person's own questions, newest first, for the Conversations tab. An answer given with rights lost since is left out. */
  async questions(caller: RequestContext): Promise<AssistantRecord[]> {
    if (!caller.identityId) return [];
    const rows = await this.db
      .select({ q: assistantQuestions, name: identities.name })
      .from(assistantQuestions)
      .leftJoin(identities, eq(identities.id, assistantQuestions.identityId))
      .where(and(eq(assistantQuestions.tenantId, caller.tenantId), eq(assistantQuestions.identityId, caller.identityId)))
      .orderBy(desc(assistantQuestions.askedAt))
      .limit(QUESTIONS_MAX);
    const now = await this.seenNow(caller);
    return rows.map(({ q, name }) => {
      const record: AssistantRecord = {
        id: q.id, askedAt: q.askedAt.toISOString(), askedBy: name, question: q.question, action: q.action as AssistantAction, answer: q.answer, ...q.trace, unverified: q.reply?.unverified ?? [], tokens: q.tokens, ms: q.ms,
      };
      return stillSees(now, q.seen) ? record : { ...record, answer: "", unverified: [], hidden: true };
    });
  }

  /**
   * What the company's questions of the last 30 days took, for its admin: counts, tokens and models, never what was asked.
   * shortcut: adds them up in the API from every question of the period, sum them in SQL once a company asks thousands a month (shortcut 176).
   */
  async usage(caller: RequestContext): Promise<AssistantUsage> {
    if (caller.access.role.key !== ADMIN_ROLE) throw new ForbiddenException("Only an admin sees the company's usage of the assistant.");
    const since = new Date(Date.now() - USAGE_DAYS * DAY_MS);
    const rows = await this.db
      .select({ action: assistantQuestions.action, trace: assistantQuestions.trace, tokens: assistantQuestions.tokens, ms: assistantQuestions.ms })
      .from(assistantQuestions)
      .where(and(eq(assistantQuestions.tenantId, caller.tenantId), gt(assistantQuestions.askedAt, since)));
    return assistantUsage(rows.map((r) => ({ action: r.action as AssistantAction, calls: r.trace.calls, tokens: r.tokens, ms: r.ms })));
  }

  /** The conversation the question goes into: the person's own one named, or a new one. Null for an API key, which has no person. */
  private async conversationFor(caller: RequestContext, input: AssistantInput, ctx: PmisContext): Promise<string | null> {
    if (!caller.identityId) return null;
    if (input.conversationId) {
      const [own] = await this.db
        .select({ id: assistantConversations.id })
        .from(assistantConversations)
        .where(and(eq(assistantConversations.id, input.conversationId), eq(assistantConversations.tenantId, caller.tenantId), eq(assistantConversations.identityId, caller.identityId)));
      if (!own) throw new AssistantError("This conversation is no longer kept. Start a new chat.");
      return own.id;
    }
    try {
      const [made] = await this.db
        .insert(assistantConversations)
        .values({ tenantId: caller.tenantId, identityId: caller.identityId, projectId: ctx.project?.id ?? null, title: input.message.replace(/\s+/g, " ").slice(0, 80) })
        .returning({ id: assistantConversations.id });
      return made!.id;
    } catch (e) {
      // Not keeping the conversation must not cost the answer.
      this.log.error("Assistant conversation could not be started", e instanceof Error ? e.stack : String(e));
      return null;
    }
  }

  /** The earlier turns of the conversation, oldest first. A turn whose answer the person may no longer see is left out. */
  private async turns(caller: RequestContext, conversationId: string, now: Seen): Promise<AssistantTurn[]> {
    const last = await this.db
      .select({ question: assistantQuestions.question, action: assistantQuestions.action, answer: assistantQuestions.answer, seen: assistantQuestions.seen })
      .from(assistantQuestions)
      .where(and(eq(assistantQuestions.tenantId, caller.tenantId), eq(assistantQuestions.conversationId, conversationId)))
      .orderBy(desc(assistantQuestions.askedAt))
      .limit(ASSISTANT_HISTORY_MAX / 2);
    return last
      .reverse()
      .filter((q) => stillSees(now, q.seen))
      .flatMap((q): AssistantTurn[] => [{ role: "user", text: q.question.slice(0, TURN_CHARS) }, ...(q.action === "error" ? [] : [{ role: "model" as const, text: q.answer.slice(0, TURN_CHARS) }])]);
  }

  private async owned(caller: RequestContext, id: string): Promise<AssistantConversation> {
    const [c] = caller.identityId
      ? await this.db
          .select()
          .from(assistantConversations)
          .where(and(eq(assistantConversations.id, id), eq(assistantConversations.tenantId, caller.tenantId), eq(assistantConversations.identityId, caller.identityId)))
      : [];
    if (!c) throw new NotFoundException("Conversation not found");
    return { id: c.id, title: c.title, projectId: c.projectId, createdAt: c.createdAt.toISOString(), lastQuestionAt: c.lastQuestionAt.toISOString() };
  }

  private async seenNow(caller: RequestContext): Promise<Seen> {
    return { permissions: caller.access.permissions, fields: caller.access.fields, projects: (await this.visibleProjects(caller)).map((p) => p.id) };
  }

  private async visibleProjects(caller: RequestContext) {
    return this.reader.allowed(caller, ProjectsController, "list") ? await this.reader.read(caller, ProjectsController, "list") : [];
  }

  private async context(caller: RequestContext, projectId?: string): Promise<PmisContext> {
    const list = await this.visibleProjects(caller);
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

  /**
   * The tokens the person used in the last 24 hours, from the token ledger: apart from the conversations, so neither a
   * restart nor deleting a chat gives the share back.
   */
  private async checkBudget(caller: RequestContext, trace: Trace) {
    const budget = Number(process.env.ASSISTANT_DAILY_TOKEN_BUDGET) || DEFAULT_DAILY_TOKENS;
    const [row] = caller.identityId
      ? await this.db
          .select({ used: sql<string>`coalesce(sum(${assistantTokenUse.tokens}), 0)` })
          .from(assistantTokenUse)
          .where(and(eq(assistantTokenUse.tenantId, caller.tenantId), eq(assistantTokenUse.identityId, caller.identityId), gt(assistantTokenUse.usedAt, new Date(Date.now() - DAY_MS))))
      : [];
    if (Number(row?.used ?? 0) + tokensOf(trace) >= budget) throw new AssistantError("You have used today's share of the assistant. The suggested questions still work, and the rest opens again within 24 hours.");
  }

  /** Adds the question's model tokens to the person's ledger, whether or not its conversation is kept. */
  private async spend(caller: RequestContext, trace: Trace, started: number) {
    const tokens = tokensOf(trace);
    if (!tokens || !caller.identityId) return;
    try {
      await this.db.insert(assistantTokenUse).values({ tenantId: caller.tenantId, identityId: caller.identityId, usedAt: new Date(started), tokens });
    } catch (e) {
      this.log.error("Assistant token use could not be recorded", e instanceof Error ? e.stack : String(e));
    }
  }

  /** Stores the question in its conversation. A failure is logged: the person still gets the answer. */
  private async keep(caller: RequestContext, kept: { conversationId: string; seen: Seen } | null, input: AssistantInput, action: AssistantAction, answer: string, reply: AssistantReply | null, trace: Trace, started: number) {
    if (!kept || !caller.identityId) return;
    try {
      const stored = reply && { ...reply, tables: reply.tables.map((t) => ({ ...t, rows: t.rows.slice(0, TABLE_ROWS_KEPT) })) };
      const askedAt = new Date(started);
      await this.db.insert(assistantQuestions).values({
        tenantId: caller.tenantId, conversationId: kept.conversationId, identityId: caller.identityId, askedAt, question: input.message, answers: input.answers ?? null,
        action, answer, reply: stored, seen: kept.seen, trace, tokens: tokensOf(trace), ms: Date.now() - started,
      });
      await this.db.update(assistantConversations).set({ lastQuestionAt: askedAt }).where(and(eq(assistantConversations.id, kept.conversationId), eq(assistantConversations.tenantId, caller.tenantId)));
    } catch (e) {
      this.log.error("Assistant question could not be kept", e instanceof Error ? e.stack : String(e));
    }
  }
}
