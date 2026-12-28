# ADR 0044 - Cortex Analyst: a read-only assistant over the API's own endpoints

Date: 2026-12-25.
Status: accepted.

## Context

People ask the same questions of the records every day: what is late, why, what is not billed, what waits for them.
Cortex Water has a chatbot built so that its core stays the same and only its knowledge changes per product.
Here an answer also has to respect companies, project membership, role rights and hidden money fields (domain model 5), and must never change a record.

## Decision

- **Core and pack.** `apps/api/src/assistant/core` plans, runs, checks and streams an answer and knows nothing of projects.
  `packs/pmis` brings the read operations, the known questions and the handbook, written from the domain model.
  Another product replaces the pack.
- **A module of the API, not a service of its own** as in Cortex Water: sign-in, tenancy, roles and redaction live here, and a second service would have to copy them.
- **Data only through GET endpoints.** An operation calls an existing controller handler through `EndpointReader`, which applies that handler's own `@Permission` and `@Redact` for the person asking and refuses anything but GET.
  There is no SQL written by the model and no second set of queries, so an answer matches the screen and cannot show what the screen hides.
- **It never writes a project record.**
  It keeps only its own conversations, in two tables of its own (ADR 0045, which replaced the history in the API's memory).
- **Cheapest route first.** A dictionary of subjects, filters and a project answers a question without a model, but only when it understands every word of it.
  Any other goes to a fast model that writes a plan of at most 4 operations; the server checks and runs it, and the same model reads out the result, or a stronger one when it needs reasoning, at most twice per question.
  Plans are kept for the day per role, rights and visible projects; figures never are, so an answer is always current.
  Figures of 100 or more that are not in the results or in what the person said are pointed out under the answer; the assistant's own earlier answers are not evidence.
  Percentages, points and durations are left out of that check: the model works them out, and a warning on every answer would be read by nobody.
- **General reads, not prepared answers.** Every operation names the columns of its rows, and a plan may filter, group, total, sort and cut them (`core/shape.ts`) or read every project at once.
  The server checks the column names and does the arithmetic, so a question nobody foresaw needs no new code and the model does not count.
- **A question asked back is part of the conversation.**
  It is shown and recorded with its choices, and the answer is sent under the question it belongs to, so each turn can be understood on its own.
- **The model is a port** (`Llm`).
  The first adapter is Gemini over REST, with a fixed list of models in `ASSISTANT_MODELS` (`packages/shared/src/assistant.ts`) that a person chooses from, or Auto.
  A model that is busy, over its limit or too slow hands over to the next on the list, until part of the answer is on the person's screen.
  A model over its limit is passed over for a while: an hour for a daily or monthly quota, else the wait Google asks for, else 5 minutes.
- **Text in the records is not trusted.**
  It reaches the model marked as data, the model can only name read operations, and the web app shows neither links nor pictures from an answer.
  Site photos come from the operation, not from the model, and the browser fetches them from the media endpoint with the rights of the person.
- **Access is a module, `assistant`,** with the view action.
  The three system roles have it; a custom role gets it from its admin.
- **Roles and access can be asked about** by the rule of the screens: everyone about their own role and the people of their projects, other roles and the company's people only for someone who may view users.
  Phone numbers and emails are never read, so they never reach the model.
- **The history follows the rights of today.**
  A person sees only their own questions; an admin sees the company's usage, not what others asked (ADR 0045).
  An answer is shown again only while the person still has every permission, money field and project they had when asking; otherwise its question stays and the answer is hidden.

## Consequences

- Records read for an answer, names and amounts included, are sent to Google when the model is used.
  The customer has to agree to it, and the key has to be of a paid plan, whose terms keep the data out of training.
- A new screen is not known to the assistant until an operation is added for its endpoint.
- Without `GEMINI_API_KEY` only the known questions are answered.
