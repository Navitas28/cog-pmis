# Cortex Analyst

A read-only assistant that answers questions about projects from the records a person may see (ADR 0044).
It is a page in the main navigation and a floating button on every other screen.

## Setting it up

| Variable | Needed | Meaning |
|---|---|---|
| `GEMINI_API_KEY` | For free questions | Secret. In the repo-root `.env` or the host's dashboard. Without it only the known questions are answered. |
| `ASSISTANT_DAILY_TOKEN_BUDGET` | No | Model tokens per person in 24 hours. Default 500000. |
| `ASSISTANT_RETENTION_DAYS` | No | Days a conversation is kept after its last question. Default 90. |

Under the question box a person chooses the model: Auto, or one of the list in `packages/shared/src/assistant.ts` (`ASSISTANT_MODELS`): Gemini 3.5 Flash Lite, 3.8 Flash, 3.6 Flash, 3.5 Flash, Helium and 4 Hydrogen.
Auto asks Flash Lite to decide what to read and the Flash models, newest first, to explain; a model chosen by hand is asked first for the whole question.
The choice is kept in their browser.
If a model is over its limit or busy, writes nothing for 15 seconds on a quick step, or has not finished in 120 seconds, the next one on the list answers.
That hand-over stops only once part of the answer is on the person's screen, because a second model would start the answer over; text they never saw, such as a plan of reads, does not count.
A model that refused is passed over for an hour when its daily or monthly quota is used up, for the wait Google asks for on a shorter limit, else for 5 minutes.
Conversations shows which model answered.
The list is in code, not in the environment: adding a model is a change to `ASSISTANT_MODELS`, with its id as `GET /v1beta/models` names it.
New chat sits beside the model choice.
The microphone in the question box types what is said, with the browser's own speech recognition (Chrome, Edge and Safari; not offered in Firefox), in the browser's language.

Admins, project managers and site engineers have it; migration `0016_assistant_roles` gives it to the last two in existing companies.
For a custom role, tick "Cortex Analyst: view" in Company settings, Roles, where it can also be taken away.

## How a question is answered

The cheapest route that fully understands the question wins:

1. **Dictionary, no model.** Lists, counts, single figures, dates, people, roles and definitions.
   Every word has to be understood, so nothing is half answered.
   A missing project is asked for at once.
   The company's own words for project and approval are understood as well as those.
2. **Fast model.** It picks the operations, the server runs them, and it reads out the result.
   The same question asked again the same day skips the picking; the figures are always read fresh.
3. **Strong model.** Only to explain results that need reasoning.

What a role may not see is refused at once, without a model.

No question is matched to a prepared answer.
A read can cover one project or all of them, and the model may have its rows filtered, grouped, totalled, sorted or cut to the first few; the server does that, so the model never counts or adds up itself.
The questions below are examples of what these reads can answer, not a list of what is allowed.

A figure of 100 or more in an answer that is not in what the person said or in the records read is pointed out under the answer.
Figures from the assistant's own earlier answers do not count as read, so one it got wrong is pointed out again.
Percentages, points and durations are not checked: the model works those out, and a warning on every answer would be read by nobody.

When something is unclear the assistant asks back.
The question stays in the chat with its choices, the reply shows both the question and the chosen answer, and Conversations keeps both, so a chat can be reviewed later.

## The history

Conversations are kept in the database (ADR 0045): `assistant_conversations` and `assistant_questions`, one row per question with its reply.
Recent chats, beside the chat on the page and in a menu of the floating window, opens one again to read it or carry on; the earlier turns are read from it on the server, never sent by the browser.
A table kept with an answer holds at most its first 500 rows.
Only the person who had a conversation can list, open, carry on or delete it, and the app says so.
The Conversations tab lists their own questions; Usage, for an admin only, adds up the company's questions of the last 30 days without showing what was asked.
An answer is kept with what the person could see when they asked: their permissions, the money fields their role shows and the projects they could open.
When they have lost any of those since, the question stays but its answer is hidden, as the screens would hide the figures, and the turn is not sent to the model again.
More rights since hide nothing.
A conversation is removed with its questions 90 days after its last question, by a daily job at 02:45 UTC (`assistant.retention`), and with its person or company.
The daily share of tokens is summed from a token ledger of the last 24 hours (`assistant_token_use`), kept apart from the conversations, so neither a restart nor deleting a chat resets it.
The plans of repeated questions stay in the API's memory: they hold no figure.

## Sample questions

Answered straight from the records, without the language model:

- How are my projects doing?
- Which projects are behind?
- How is SH17-W doing?
- What is the overall progress of each project this month versus last month?
- Which activities are late on Whitefield Residences?
- Which locations are behind?
- Show open snags
- Which tasks are overdue?
- What are my tasks?
- What is waiting for my approval?
- What data is missing?
- When will the project finish? Which projects are behind baseline, and by how many days?
- Show open snags in all projects
- Which variations are pending, and what is their value?
- Which BOQ items are not allocated to any location?
- Show the latest photos
- How many open snags are there?
- What was done on site yesterday?
- How much have we received so far?
- What work is measured but not billed yet?
- Where is cost running over budget?
- Show unpaid vendor invoices
- What access do I have? Can I delete snags?
- Who is working on SH17-W?
- Who approves variations?
- For whoever manages users: What can a site engineer do? Who can delete snags? Show all roles
- What is retention? What does critical path mean? What is a variation?

With the language model:

- Why is SH17-W delayed, and what should we do first?
- Which work is measured but not billed yet, and what is it worth?
- What has the customer not certified on the last bill?
- Where does the site report more than the camera AI sees?
- What was done on site yesterday, and what is blocking work?
- Which items missed their target last month because of a hindrance?
- How much have we received and paid so far, and what is expected in the next three months?
- How much would the contract value change if every pending variation is approved?
- Which milestones will slip, and what is pushing them?
- Which drawings hold back the design freeze?
- Which activities should have started by now but have not, and which of them hold up others?
- What work is planned this week?
- Which locations have had no progress entry in the last 7 days?
- Where do measured and reported quantities differ most?
- Which AI observations were rejected this week, by whom and why?
- What needs my attention today?
- How do I import a schedule from MS Project? Why can I not see a project?

It says so when something is not recorded: manpower, equipment, material stock, weather and safety are not.
The BOQ keeps how many items each revision changed and what variations changed per item, but not the values from before an import.

## Changing what it knows

Everything about this product is in `apps/api/src/assistant/packs/pmis`:

- `operations.ts` - what it can read.
  Add one for a new screen: name the GET endpoint, shape its rows and list their columns, which is what a question can filter and total by.
  `apps/api/test/assistant.test.ts` fails until the new one is tried there, and checks that it only reads.
- `dictionary.ts` - subjects answered without the model: the words for each, its filters and how a row reads.
  Add a synonym or a subject here first; `dictionary.test.ts` holds example questions, and some that must go to the model.
- `intents.ts` - whole sentences the dictionary cannot express.
- `handbook.ts` - definitions, how to look into a question, and the steps for common jobs in the system (sections marked `guide`; update them when a screen or a button changes).
  Change `domain-model.md` first.
- `pack.ts` - the rules the model follows.
