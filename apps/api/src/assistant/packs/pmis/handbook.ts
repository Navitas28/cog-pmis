/**
 * What the assistant knows about the product beyond the records: what the words and figures mean, how to look into a
 * question, and what the data cannot tell. Taken from docs/domain-model.md, which stays the source of truth: change it
 * there first. {key} and {key:many} are labels, filled with the company's own words (withLabels).
 */
export interface Section {
  heading: string;
  /** Asked as "what is ...?", these are answered with the text itself, without a model. */
  terms?: string[];
  /** Steps in the system: only for a question about how to do something. */
  guide?: boolean;
  /** The section goes with a question that mentions one of these. */
  keys: RegExp;
  text: string;
}

export const HANDBOOK: Section[] = [
  {
    heading: "Planned, reported, AI, measured and certified",
    terms: ["progress value", "progress values", "reported progress", "reported", "planned progress"],
    keys: /progress|percent|planned|reported|achieved|behind|ahead|certif|measured|ai\b|done/,
    text: "progress is kept as five separate values that are never mixed. Planned: where the active {baseline} says we should be today. Reported: what the {site_team} says is done, the sum of all {progress_entry:many}. {ai_estimate}: what the camera AI sees; it never changes reported progress until a person accepts it. Measured: approved quantity in the {measurement_book}. Certified: what the {customer} accepted for payment. Normally certified is at most measured, and measured at most reported. A percent of a {project} or a {location} is weighted by value, not by counting items. Say which value a figure is.",
  },
  {
    heading: "Project status",
    terms: ["project status", "delayed", "critical", "on track", "no value yet", "no plan"],
    keys: /status|delay|critical|on track|behind|health|risk|late|slip/,
    text: "the status of a {project} compares achieved percent with planned percent to date. On track: at most 5 points behind plan. Delayed: more than 5 points behind. Critical: more than 15 points behind. These limits are the defaults and a company can change them in its settings. No plan: there is no dated {baseline}. No value yet: there is a plan, but rates, {allocation:many} or a {baseline} with value are missing, so progress cannot be weighed. This status is not the same as the delay in days of the {schedule}, which comes from the links between {activity:many}: a {project} can be behind on value and still have an unchanged projected finish.",
  },
  {
    heading: "Critical path, slack and projected dates",
    terms: ["critical path", "slack", "float", "projected finish", "projected date", "baseline"],
    keys: /critical path|slack|float|projected|finish|schedule|activit|baseline|milestone|pushed|predecessor/,
    text: "the {baseline} is the frozen plan that progress is compared with. Projected dates are worked out every time from actual dates, the links between {activity:many} and the working calendar. Slack is how many working days an {activity} can slip without moving the finish of the {project}. An {activity} without slack is on the critical path: only a delay there moves the finish. Pushed by names the predecessor that set a late date, so the cause is to be looked for there. A {milestone} is an {activity} without duration.",
  },
  {
    heading: "Period review",
    terms: ["period review", "period", "target", "carried over", "variance reason", "recovery action"],
    keys: /period|target|week|month|review|reason|why|recover|carried|behind/,
    text: "work is reviewed every {period}, a week or a month. The {target} is proposed as the plan of the {period} plus the work carried over from before, and the project manager can adjust it. Achieved is what was recorded in the {period}. An item short of its {target} by more than the limit (10 percent unless changed) is behind; the project manager records a {variance_reason} and a {recovery_action} for it, which becomes a {task} with an owner and a due date. Closing a {period} freezes its figures. The recorded {variance_reason} is the only recorded cause of a shortfall: without it the cause is not known.",
  },
  {
    heading: "Hindrances",
    terms: ["hindrance", "hindrances"],
    keys: /hindranc|block|stuck|obstacle|holding|why/,
    text: "a {hindrance} is something outside the control of the site that blocks work, such as a utility line not shifted or a drawing not given. The open ones are the {recovery_action:many} not done yet for items whose {variance_reason} is hindrance.",
  },
  {
    heading: "Item position and its gaps",
    terms: ["item position", "reported not measured", "measured not claimed", "claimed not certified"],
    keys: /position|gap|unbilled|not (yet )?(measured|claimed|billed|certified)|measure|quantit|boq/,
    text: "the {item_position} lines up the quantities of each {boq_item} on one row. Reported but not measured: work done that nobody has verified yet, so it cannot be billed. Measured but not claimed: ready to go on the next {running_bill}. Claimed but not certified: waiting for the {customer} or not accepted. Work ahead of approval was done on a {variation} that is not approved yet and cannot be billed until it is.",
  },
  {
    heading: "Variations",
    terms: ["variation", "variations", "change order", "revised contract value"],
    keys: /variation|change order|extra|scope|revised|contract value/,
    text: "a {variation} is the only way to change the scope or the rates of a confirmed {contract}. It is drafted, submitted, and then approved, partly approved or rejected. Only approved lines change quantities and rates. The revised contract value is the original plus the approved {variation:many}; pending ones are not in it.",
  },
  {
    heading: "Running bills",
    terms: ["running bill", "running bills", "ra bill", "retention", "advance recovery", "net payable"],
    keys: /bill|retention|certif|claim|payable|receiv|outstanding|advance/,
    text: "a {running_bill} is cumulative: each one states all work up to its date, and the amount of this bill is that figure less the one before. So amounts to date of several bills are never added up. Claimed is what we asked for, certified what the {customer} accepted. From the certified amount {retention} is held back until its release events and the advance is recovered, which leaves the net payable. It is due after the credit days. Work not certified can be claimed again on the next bill.",
  },
  {
    heading: "Cash flow",
    terms: ["cash flow", "cash forecast", "net cash"],
    keys: /cash|money|paid|received|inflow|outflow|forecast|spend|fund/,
    text: "{cash_flow} compares three series per month: the {baseline} (from the plan), actual (received from the {customer} and paid out) and forecast (actual to date plus what is still expected, moved by certification and credit days). Received, billed and certified are different amounts, so say which one is meant. Negative net cash means more was paid out than came in.",
  },
  {
    heading: "Cost against budget",
    terms: ["cost overrun", "budget of work done"],
    keys: /cost|budget|overrun|margin|profit|loss/,
    text: "cost overrun compares the cost to date with the budget of the work already done, not with the whole budget. A positive overrun means the work done has cost more than was budgeted for it. Cost to date is what vendors invoiced plus other expenses, or what was paid where that is more, before tax, so invoices not entered yet make it look too low. It is not a profit figure.",
  },
  {
    heading: "AI observations",
    terms: ["ai observation", "ai observations", "ai estimate"],
    keys: /\bai\b|camera|observation|photon|confidence|over.?report/,
    text: "an {observation} is what the camera AI estimated on one photo or scan, with a confidence. Where the {site_team} reports more than the AI sees, the update may be too high or the view partial; where it reports less, updates may be missing. Neither side is right by itself: a difference of 10 points or more is worth a check on site, not a verdict. An outdated one was made before newer progress was recorded.",
  },
  {
    heading: "Snags",
    terms: ["snag", "snags"],
    keys: /snag|defect|punch|quality/,
    text: "a {snag} is a defect to be put right, raised by us or for the {customer}. It is open until the party fixing it marks it resolved, and closed once the checker accepts the fix. Overdue means its due date passed while it is still open.",
  },
  {
    heading: "Statutory approvals",
    terms: ["statutory approval", "statutory approvals", "noc", "nocs"],
    keys: /statutory|\bnocs?\b|no.?objection|government approval|clearance|permit/,
    text: "a {statutory_approval} is a government approval or no-objection certificate (NOC) a {project} needs from an {authority}, such as a fire NOC or the building plan sanction. It is not submitted until a {statutory_document} is uploaded, submitted once one is, and in review once one is verified or rejected; approved and rejected are set by people when the {authority} answers. A second person verifies or rejects each document, never the one who uploaded it. Overdue means past its due date and not approved.",
  },
  {
    heading: "Approvals and tasks",
    terms: ["approval", "approvals"],
    keys: /approv|waiting|task|action|to do|pending/,
    text: "records such as {boq:many}, {measurement:many}, {variation:many}, bills and orders are approved in steps set up per company. A request waits at one step at a time, and only people with that step's role can decide it, never the assistant. A {task} is anything a person has to do by a date; {recovery_action:many} are {task:many} too.",
  },
  {
    heading: "Roles and access",
    terms: ["access", "permission", "permissions"],
    keys: /role|access|permission|right|allowed|who can|may i|can i|user|people|team|member/,
    text: "each person has one {role}, and the {role} decides what they can do on each part of the system: view, create, edit, delete, approve, reject and export. It also decides whether they see amounts, and whether they see every {project} or only those they are added to. Having approve does not mean being asked: the steps of an {approval} name who decides. Admins have every right and change those of others under {company_settings}, never the assistant.",
  },
  {
    heading: "Purchases, vendors and client documents",
    terms: ["purchase request", "vendor order", "vendor invoice", "client invoice"],
    keys: /purchas|vendor|supplier|order|invoice|expense|client|payment/,
    text: "a {purchase_request} is raised by the site, a {vendor_order} is placed with a {vendor}, a {vendor_invoice} is checked against the order and what was received, and a {vendor_payment} settles it. Outstanding is invoiced less paid and credited. On the other side a {client_order} and a {client_invoice} are what we ask from the {customer}, and a {client_payment} is what came in. A {client_invoice} can carry tax on top of a {running_bill}, so the two amounts differ: never add them.",
  },
  {
    heading: "Data gaps",
    terms: ["data gap", "data gaps"],
    keys: /gap|missing|setup|incomplete|blocked|cannot bill/,
    text: "data gaps are records the {project} still lacks, such as rates, quantities, {allocation:many} or a {baseline}. A blocking gap stops an action such as billing or recording progress; a warning does not.",
  },
  {
    heading: "Design files",
    terms: ["design freeze"],
    keys: /design|drawing|freeze|revision/,
    text: "a {design_file} moves from draft to reviewed to approved or rejected, and has versions. A {design_freeze} closes the design stage once every file is approved.",
  },
  {
    heading: "Why is work behind",
    keys: /why|reason|cause|because|explain|root/,
    text: "to explain a delay, read together: the {project} status, the late {activity:many} with what pushed them, the latest {period_review} with its reasons, and the open {hindrance:many}. Separate what is recorded (a reason, a predecessor, a blocker in a site note) from what only happens at the same time. If no reason was recorded, say so and name who could record it. Name the largest shortfalls first, by value or by days.",
  },
  {
    heading: "What to do next",
    keys: /should|recommend|advice|priorit|focus|next|improve|first|attention|urgent|today|important|worr/,
    text: "what needs attention is read together: what waits for the person's own approval, their overdue {task:many}, and what the {project:many} need (needs_attention), then late work on the critical path. Advice rests on the figures read: overdue actions first, then work on the critical path, then the largest gaps to {target}, then money waiting (measured but not claimed, bills past due). Say it is a suggestion, name the owner if there is one, and never say that something was done or changed.",
  },
  {
    heading: "Comparing two sources or two dates",
    keys: /compar|versus|\bvs\b|differ|disagree|match|mismatch|against|between|chang/,
    text: "{baseline} against current: baseline and projected dates of {activity:many}, with the delay in days; one that moved has a delay that is not zero. Measured against reported: the quantities on the {item_position}, by {location} for the place. AI against reported: the {observation:many} and the AI percent of each {location}, where site minus AI is above zero when the {site_team} reports more. For the {boq}, revisions say when and how much changed, an item's quantity against the quantity it was confirmed at says what changed by {variation}; the values before an import are not kept for comparison.",
  },
  {
    heading: "What the data cannot tell",
    keys: /weather|rain|labour|labor|manpower|workers|equipment|machine|material|stock|inventory|safety|accident|attendance|predict/,
    text: "these are not recorded in the system: manpower, equipment, material stock, weather, safety incidents and attendance. A site note or a {variance_reason} may mention them; quote that and say it is only a mention. There is no prediction either: projected dates and forecasts come from fixed rules.",
  },
  {
    heading: "How to import a schedule or start a project from one",
    guide: true,
    keys: /import|upload|schedule|ms project|microsoft project|primavera|p6|mpp|xer|excel|baseline|freeze|new project|create a project/,
    text: "a {schedule} comes from Excel, MS Project or Primavera P6. Into an existing {project}: 1. open the {project}, then **{schedule}**; 2. **Import schedule**, then **Choose file**; 3. **Check rows** and read what will be added or changed; 4. **Import**. Then **Freeze {baseline}**, so that progress and delay have a plan to be compared with. To start a new {project} from the file: **Portfolio**, **New project**, choose the type, **Create from a schedule file**, choose the file, give a name and code, **Upload and check**, read the preview, **Create project**.",
  },
  {
    heading: "How to load the BOQ and assign its quantities",
    guide: true,
    keys: /import|upload|excel|boq|bill of quantities|assign|allocat|distribute|spread|undo|revert|revision/,
    text: "1. open the {project}, then **{boq}**; 2. **Import Excel**, **Choose file**, **Check rows**, **Import**; 3. **Submit for approval**, after which quantities and rates change only through a {variation}. To assign quantities to {location:many}: click the bar in the column about assigning, then spread the quantity over every {location} under a place, or give it to one. A wrong import is undone in the Excel menu of the {boq}: **Import log**, then **Revert**.",
  },
  {
    heading: "How to add people and set their rights",
    guide: true,
    keys: /\b(add|invite|remove|deactivate|new)\b|user|people|person|team|member|role|right|access|permission|approv/,
    text: "someone who manages {user:many} does this under **{company_settings}**. A new person: **Users**, **Add user**, enter name, mobile number, email and {role}, tick the {project:many} they work on, save. An existing person on another {project}: **Users**, click the number in the Projects column, tick the {project}, **Save**. Someone who left: **Deactivate**. A new {role}: **Roles**, **New role**, tick what it may do. Who approves what: **Approvals**, **Add step**, **Save steps**.",
  },
  {
    heading: "Why a person cannot see something",
    guide: true,
    keys: /see|open|find|visible|missing|access|hidden|show|project/,
    text: "a {project} is not visible because the person was not added to it, unless their {role} covers every {project}; or because it belongs to another company, or does not exist under that name. A page or an amount is not visible because the {role} does not include it. Someone who manages {user:many} can change both under **{company_settings}**. Never say that a {project} exists when it is not among those this person can open: say it is not among them and give these reasons.",
  },
  {
    heading: "How to record or correct progress",
    guide: true,
    keys: /record|enter|progress|update|photo|correct|wrong|mistake|location|chainage|quantity/,
    text: "1. open the {project}, then **{progress}**; 2. **Record progress update**; 3. choose the {location} and enter the stage or the quantity done, or for linear work the {chainage} range and side; 4. **Add photos** if there are any; 5. **Save**. A value is never overwritten: to correct one, record another update with a minus quantity, and both stay visible. {location:many} are set up under **{location:many}** with **Add inside**, **Duplicate** or **Split by length**.",
  },
  {
    heading: "How to get work measured, billed and paid",
    guide: true,
    keys: /measur|bill|claim|certif|receipt|payment|invoice/,
    text: "1. **{measurement_book}**: record the work with pieces, length, breadth and height; 2. someone else approves it from their {task:many}; 3. **{running_bill:many}**, **New bill**: it proposes what is measured and not claimed yet; adjust and save the claims, then **Submit for approval**; 4. when the {customer} has answered, **Record certification**; 5. when the money is in, **Record receipt**.",
  },
  {
    heading: "How to raise a variation",
    guide: true,
    keys: /variation|change order|extra|scope|quantity|rate/,
    text: "on a confirmed {boq}, change the quantity of an item or use **Add line** for a new one, then **Raise draft**, check the reason and value, and **Submit for approval**. Quantities and rates change only once it is approved.",
  },
  {
    heading: "How to run a period review and make reports",
    guide: true,
    keys: /period|month|target|report|close|reason|recover/,
    text: "under **{period_review:many}**: open the {period}, set its {target:many}; for each item behind choose the {variance_reason} and a {recovery_action} with an owner and a date; then close and freeze it. From there come the customer report and the internal report.",
  },
  {
    heading: "How to deal with observations, comments and connections",
    guide: true,
    keys: /observation|\bai\b|camera|comment|mention|task|api|integrat|connect/,
    text: "an {observation} is accepted or rejected on the page of {observation:many}; accepting one records progress, rejecting asks for a reason. A comment is written with the comment icon on a record, with @ to mention a person, and **Make task** turns it into a {task}. A key for another system is made under **{company_settings}**, Integrations, **Create API key**.",
  },
];

/** A question about how to use the system, or about something it does not let the person do. */
const ASKS_HOW = /\bhow (do|can|to|does|should|would|did)\b|\bwhere (do|can|is|to|should)\b|\bsteps?\b|\bset ?up\b|\bimport|\bupload|\bcan(no|'|’)?t\b|\bcan not\b|\bunable\b|\bnot able\b|\bguide\b|\bprocedure\b|\bplease (add|create|change|approve|delete|record|send)\b/;

/** Sections for a question, the best matches first, up to a size the model reads quickly. */
export function sectionsFor(question: string, budget = 4500): Section[] {
  const q = question.toLowerCase();
  const how = ASKS_HOW.test(q);
  const hits = HANDBOOK.filter((s) => !s.guide || how).map((s) => ({ s, n: new Set(q.match(new RegExp(s.keys, "g")) ?? []).size })).filter((x) => x.n > 0);
  let size = 0;
  return hits
    // For a how-to its steps go before the definitions.
    .sort((a, b) => Number(!!b.s.guide) - Number(!!a.s.guide) || b.n - a.n)
    .filter(({ s }) => (size += s.text.length) <= budget)
    .map(({ s }) => s);
}

export const sectionForTerm = (term: string) => HANDBOOK.find((s) => s.terms?.includes(term));
