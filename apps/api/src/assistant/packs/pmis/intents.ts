import { MODULES, withLabels } from "@pmis/shared";
import type { Known, OpResult, Row, Step } from "../../core/pack";
import { formatDate } from "../../../common/dates";
import { approvers, bullets, lookUp, lower, statusLine, stem } from "./dictionary";
import { sectionForTerm } from "./handbook";
import { operations, type PmisContext, type ProjectRef } from "./operations";

/**
 * Whole sentences answered without a model planning them, for what the dictionary's subject and filters cannot
 * express. Each pattern matches the whole question once the project's name is taken out of it (@p stands for it).
 */
interface Intent {
  id: string;
  match: RegExp;
  /** Null when the words are not known after all: the question goes on. */
  steps: (ctx: PmisContext, m: RegExpExecArray) => Step[] | null;
  /** Left out when the results need reasoning. */
  say?: (ctx: PmisContext, results: OpResult[], m: RegExpExecArray) => string;
}

const VERBS: Record<string, string> = { view: "view", see: "view", open: "view", read: "view", create: "create", add: "create", raise: "create", make: "create", record: "create", edit: "edit", change: "edit", update: "edit", modify: "edit", delete: "delete", remove: "delete", approve: "approve", reject: "reject", export: "export", download: "export" };
const VERB = Object.keys(VERBS).join("|");
const ALIASES: Record<string, string> = { bill: "bills", "ra bill": "bills", drawing: "design", "design file": "design", measurement: "measurements", progress: "progress", people: "users", team: "users", role: "users", "purchase order": "vendor_orders", boq: "boq", budget: "cash", "cash flow": "cash" };
/** The part of the system a person means, by the company's word for it. */
function moduleNamed(ctx: PmisContext, words: string) {
  const w = stem(words).trim();
  return MODULES.find((m) => m.key === ALIASES[w] || [ctx.label(m.labelKey), ctx.label(m.labelKey, "many"), m.key.replace(/_/g, " ")].some((l) => stem(l).trim() === w));
}
/** A role by its label or key; undefined for the person's own. Other names are checked by the operation. */
const roleNamed = (words: string) => (words === "i" ? {} : { role: words.replace(/^(?:a|an|the|our) /, "").replace(/([^s])s$/, "$1") });

const INTENTS: Intent[] = [
  {
    id: "help",
    match: /^(?:hi|hello|hey|help|good (?:morning|afternoon|evening)|what can (?:you do|i ask|i ask you)|who are you|how can you help(?: me)?)$/,
    steps: () => [],
    say: (ctx) => `I answer questions about your ${lower(ctx, "project")} from the records you can see, and never change them. For example:\n\n- How are my ${lower(ctx, "project")} doing?\n- Which ${lower(ctx, "activity")} are late?\n- How many open ${lower(ctx, "snag")} are there?\n- What is waiting for my ${lower(ctx, "approval", 1)}?\n- When will the ${lower(ctx, "project", 1)} finish?\n- What access do I have?`,
  },
  { id: "thanks", match: /^(?:thanks|thank you|ok|okay|great|ok thanks)$/, steps: () => [], say: () => "You are welcome. Ask me anything else about your records." },
  {
    id: "may",
    match: new RegExp(`^(?:can|may|(?:am|is|are)(?=.* allowed to )) (i|(?:an? |the )?[a-z ]+?) (?:allowed to )?(${VERB}) (?:an? |the |our |new )?(.+)$`),
    steps(ctx, m) {
      const module = moduleNamed(ctx, m[3]!);
      return module && !/^(we|you|he|she|they|it|there)$/.test(m[1]!) ? [{ op: "access", args: { module: module.key, ...roleNamed(m[1]!) } }] : null;
    },
    say(ctx, [r], m) {
      const row = m[1] === "i" ? r!.rows.find((x) => x.role === (r!.facts as { own_role: string }).own_role)! : r!.rows[0]!;
      const action = VERBS[m[2]!]!;
      const may = String(row.actions).split(", ").includes(action);
      const { part } = r!.facts as { part: string };
      return `**${may ? "Yes" : "No"}.** ${m[1] === "i" ? `Your role (${row.role})` : row.role} ${may ? "may" : "may not"} ${action} on ${part}.${row.actions === "none" ? "" : ` Its rights there: ${row.actions}.`}${may && action === "approve" ? ` The ${lower(ctx, "approval", 1)} steps of the company name who is asked.` : ""}`;
    },
  },
  {
    id: "who_approves",
    match: /^who (?:can |must |has to |needs to )?approves? (?:an? |the |our )?(.+)$/,
    steps(ctx, m) {
      const module = moduleNamed(ctx, m[1]!);
      return module ? [{ op: "approval_steps", args: { module: module.key, table: true } }] : null;
    },
    say: (_, [r]) => approvers(r!),
  },
  {
    id: "who_may",
    match: new RegExp(`^(?:who|which roles?) (?:can|may|is allowed to|are allowed to) (${VERB}) (?:an? |the |our |new )?(.+)$`),
    steps(ctx, m) {
      const module = moduleNamed(ctx, m[2]!);
      return module ? [{ op: "access", args: { module: module.key, all: true, table: true } }] : null;
    },
    say(_, [r], m) {
      const may = r!.rows.filter((x) => String(x.actions).split(", ").includes(VERBS[m[1]!]!));
      const { part } = r!.facts as { part: string };
      return may.length ? `These roles may ${VERBS[m[1]!]} on ${part}:\n\n${bullets(may, (x) => `**${x.role}** (${x.people} ${x.people === 1 ? "person" : "people"})`)}` : `No role may ${VERBS[m[1]!]} on ${part}.`;
    },
  },
  {
    id: "term",
    match: /^what (?:is|are|does|do) (?:an? |the )?(.+?)(?: mean| stand for)?$/,
    steps: (_, m) => (sectionForTerm(m[1]!) ? [] : null),
    say: (ctx, _, m) => withLabels(sectionForTerm(m[1]!)!.text, ctx.label),
  },
  {
    id: "project_status",
    match: /^(?:how is (?:@p|this project|the project)(?: doing| going| progressing)?|(?:what is )?(?:the )?(?:status|progress)(?: of| on| for) (?:@p|this project|the project))$/,
    steps: (ctx) => [{ op: "portfolio_overview", args: ctx.project ? { project: ctx.project.id } : {} }],
    say(ctx, [r]) {
      return r!.rows
        .map((p) => {
          const open = [
            p.items_behind_in_period ? `${p.items_behind_in_period} items behind ${lower(ctx, "target", 1)} in the ${lower(ctx, "period", 1)} ${p.period}` : "",
            p.overdue_actions ? `${p.overdue_actions} overdue ${lower(ctx, "recovery_action", Number(p.overdue_actions))}` : "",
            p.ai_to_review ? `${p.ai_to_review} ${lower(ctx, "observation", Number(p.ai_to_review))} to review` : "",
          ].filter(Boolean);
          return `${statusLine(p)}.${open.length ? `\n\nOpen now:\n${open.map((o) => `- ${o}`).join("\n")}` : ""}${p.finish ? `\n\nFinish: ${p.finish}.` : ""}`;
        })
        .join("\n\n");
    },
  },
  {
    id: "portfolio",
    match: /^(?:how are (?:my|our|all|all my|all our|the) projects(?: doing| going)?|(?:which|what) projects are (?:delayed|behind|behind plan|behind schedule|late|critical)|(?:give me )?(?:a |the )?(?:portfolio|company) (?:overview|status|summary))$/,
    steps: () => [{ op: "portfolio_overview", args: { table: true } }],
    say(ctx, [r], m) {
      // "critical" is a status of its own; the other words mean anything behind plan.
      const wanted = /critical$/.test(m[0]) ? [ctx.label("critical")] : /^(which|what)/.test(m[0]) ? [ctx.label("critical"), ctx.label("delayed")] : null;
      const rows = wanted ? r!.rows.filter((p) => wanted.includes(String(p.status))) : r!.rows;
      const head = wanted ? `**${rows.length} of ${r!.rows.length}** ${lower(ctx, "project", r!.rows.length)} ${rows.length === 1 ? "is" : "are"} ${wanted.length === 1 ? "critical" : "behind plan"}.` : `**${rows.length} ${lower(ctx, "project", rows.length)}**.`;
      const worst = [...rows].sort((a, b) => Number(a.gap_points ?? 0) - Number(b.gap_points ?? 0));
      return `${head}\n\n${bullets(worst, statusLine)}`;
    },
  },
  {
    id: "month_comparison",
    match: /^(?:(?:what is|show|show me|give me|compare) )?(?:the )?(?:overall |monthly )?progress (?:of|for|on|across) (?:@p|this project|the project|(?:each|every|all|all the|all my|all our|my|our) projects?) (?:for |in )?this month (?:versus|vs|against|and|with|to|compared to|compared with) (?:the )?(?:last|previous) month$/,
    steps: (ctx, m) => [{ op: "monthly_progress", args: { table: true, ...(ctx.project && /@p|(this|the) project/.test(m[0]) ? { project: ctx.project.id } : {}) } }],
    say(_, [r]) {
      const f = r!.facts as { as_of: string };
      const points = (v: Row[string]) => `${Number(v) > 0 ? "+" : ""}${v} points`;
      return `This month up to ${f.as_of}, against the whole of last month:\n\n${bullets(r!.rows, (p) =>
        p.achieved_percent === null
          ? `**${p.project}**: no priced work to measure progress on`
          : `**${p.project}**: **${points(p.achieved_points!)}** this month, ${points(p.previous_achieved_points!)} last month. Now ${p.achieved_percent}% achieved${p.planned_percent === null ? "" : ` against ${p.planned_percent}% planned`}`,
      )}`;
    },
  },
  {
    // The reads are always the same, the explanation needs the model.
    id: "why_behind",
    match: /^why (?:is|are) (?:@p|this project|the project|we) (?:delayed|behind|behind plan|behind (?:the )?baseline|behind schedule|late|slipping)$/,
    steps(ctx) {
      const project = ctx.project ? { project: ctx.project.id } : {};
      return [
        { op: "portfolio_overview", args: project },
        { op: "schedule", args: { ...project, filter: "late" } },
        { op: "period_review", args: project },
        { op: "hindrances", args: project },
      ].filter((s) => operations[s.op]!.allowed(ctx));
    },
  },
];

const words = (s: string) => s.toLowerCase().replace(/['’]s\b/g, " is").replace(/[^a-z0-9]+/g, " ").trim();

/** Words the sentences below are written in, which a company may call otherwise: its own words are read as these. */
const RENAMED = ["project", "approval", "baseline"] as const;
function inKeyWords(ctx: PmisContext, text: string): string {
  let out = ` ${text} `;
  for (const key of RENAMED) {
    for (const [form, word] of [["many", `${key}s`], ["one", key]] as const) {
      const own = words(ctx.label(key, form));
      if (own && own !== word) out = out.replaceAll(` ${own} `, ` ${word} `);
    }
  }
  return out.trim();
}

/** Takes the one project a question names out of it. Null when it names several. */
function takeProject(question: string, projects: ProjectRef[]): { text: string; project: ProjectRef | null } | null {
  let text = ` ${words(question)} `;
  let project: ProjectRef | null = null;
  const names = projects
    .flatMap((p) => [p.name, p.name.split(",")[0]!, p.code].map((n) => ({ p, n: ` ${words(n)} ` })))
    .filter(({ n }) => n.trim().length > 2)
    .sort((a, b) => b.n.length - a.n.length);
  for (const { p, n } of names) {
    if (!text.includes(n)) continue;
    if (project && project.id !== p.id) return null;
    // Two projects of one name cannot be told apart here.
    if (names.some((o) => o.n === n && o.p.id !== p.id)) return null;
    project = p;
    text = text.replace(n, " @p ");
  }
  return { text: text.trim(), project };
}

/** Sentences that say what the dictionary knows as a subject, in its words. */
const PROJECT = "(@p|this project|the project|we|it)";
const REWRITES: [RegExp, string][] = [
  [new RegExp(`^when (?:will|does|is) ${PROJECT} (?:going to |expected to |likely to )?(?:finish|complete|end|be (?:complete|completed|finished|done|ready|over))((?: on @p)?)$`), "finish date of $1$2"],
  [new RegExp(`^when did ${PROJECT} start((?: on @p)?)$`), "start date of $1$2"],
  [/^who (?:is|are) (?:on|working on|working at|in) /, "team on "],
  [/^what (?:can|may) i (?:do|see|access)$|^what am i allowed to (?:do|see|access)$/, "my access"],
  [/^what (?:can|may) (.+) (?:do|see|access)$/, "access of $1"],
];
const rewritten = (text: string) => REWRITES.reduce((t, [from, to]) => t.replace(from, to), text).replace(/ of (we|it)\b/, " of the project");

/** Dates as people write them. */
const readable = (text: string) => text.replace(/\b\d{4}-\d{2}-\d{2}\b/g, formatDate);

export function knownQuestion(asked: PmisContext, question: string): Known<PmisContext> | null {
  // The answer to "Which project?" stands on a line of its own under the question.
  const taken = takeProject(question.replace(/\n[^\n?]+\? ([^\n?]+)$/, " on $1"), asked.projects);
  if (!taken) return null;
  const text = inKeyWords(asked, taken.text.replace(/^(?:please|can you|could you|hi|hello|hey) (?=.)/, "").replace(/ please$/, ""));
  const ctx = { ...asked, project: taken.project ?? asked.project ?? (asked.projects.length === 1 ? asked.projects[0]! : null) };
  for (const intent of INTENTS) {
    const m = intent.match.exec(text);
    const steps = m && intent.steps(ctx, m);
    if (!steps) continue;
    const { say } = intent;
    return { id: intent.id, ctx, steps, say: say && ((results) => readable(say(ctx, results, m))) };
  }
  const found = lookUp(ctx, rewritten(text));
  return found && { ...found, say: found.say && ((results) => readable(found.say!(results))) };
}
