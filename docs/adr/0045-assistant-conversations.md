# ADR 0045 - Cortex Analyst keeps conversations

Date: 2026-12-28.
Status: accepted. Amends ADR 0044.

## Context

ADR 0044 kept the questions asked of Cortex Analyst in the API's memory (shortcut 172).
A restart or a deploy lost them, a person could not come back to a chat, and the daily share of tokens started again.
People want to reopen a conversation days later and carry on asking.

## Decision

- **The assistant writes its own conversations, and nothing else.**
  It still never writes a project record; ADR 0044's "never writes to the database" becomes "writes only `assistant_conversations`, `assistant_questions` and `assistant_token_use`".
- **A conversation** has an owner (the person), an optional project and a title (its first question).
  **A question** is one row with what was asked, the answers chosen to questions asked back, and the reply: its text, the questions asked back, the figures to check, the photo ids and each table with at most 500 rows.
  It also keeps what answering took (reads, handbook sections, model calls, tokens, time) and what the person could see when asking: permissions, money fields and projects.
- **The earlier turns are read from the conversation**, not sent by the browser.
  A turn whose answer the person may no longer see is left out, so a figure they lost the right to never reaches the model again.
- **Only the person who had a conversation can list, open, carry on or delete it.**
  An admin sees the company's usage (questions, failures, tokens, models), not other people's questions or answers.
- **An answer follows the rights of today** (ADR 0044): shown again only while the person still has every permission, money field and project they had when asking; otherwise the question stays and the answer is hidden.
- **Kept for 90 days** after a conversation's last question (`ASSISTANT_RETENTION_DAYS`).
  A daily job removes older ones with their questions.
  Deleting a person or a company deletes their conversations.
- **The daily share of tokens** is summed from a ledger of its own, `assistant_token_use`, over the last 24 hours.
  It is kept apart from the conversations, so neither a restart nor deleting a chat gives the share back; the daily job removes rows older than two days.
  The plans of repeated questions stay in memory: they hold no figure and only save a model call.
- **Saving never costs the answer**: when a question cannot be stored, the person still gets the answer and the failure is logged.

## Consequences

- Answers, amounts included, are now stored in the database for up to 90 days.
  They are shown only to the person who asked and only while their rights still cover them.
- A table in a reopened conversation shows at most its first 500 rows.
- Usage over a period is read from the stored questions of that period.
