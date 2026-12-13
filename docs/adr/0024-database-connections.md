# ADR 0024 - Database connections and pooling

Date: 2026-12-13. Status: accepted.

## Context

The API reached Supabase through its shared pooler (Supavisor) in session mode, port 5432.
In session mode every client connection holds one of the pooler's server connections for as long as it is open, and the pooler allows `pool_size` of them (15 on our compute).
One API process opened up to 14: 10 in its own pool and 4 for pg-boss.
A dev API restarting beside anything else (a script, another checkout, sessions of a process that was just killed) filled the pooler, and every request that needed a new connection failed with `(EMAXCONNSESSION) max clients reached in session mode`, shown to people as a bare 500.
The pool also had no timeout for getting a connection, so a full pool made requests hang, and no listener for errors on idle connections, so a connection dropped by the pooler could crash the process.

A review against the Supabase, node-postgres, Drizzle and pg-boss documentation and source confirmed what the code relies on:

- Our advisory locks are `pg_advisory_xact_lock`, held for one transaction.
- The API sets no session state (`SET`, `LISTEN`, temporary tables, cursors), and Drizzle names a prepared statement only for `.prepare(name)`, which we never call, so node-postgres sends unnamed statements.
- pg-boss 12 also takes only transaction-level advisory locks, and opens a `LISTEN` connection only with `useListenNotify`, which we do not set.
- Supabase recommends the transaction pooler (port 6543) for application servers with many short queries, and the direct connection for migrations and long-lived backends; the session pooler is the fallback for networks without IPv6.

## Decision

- **Two connections.**
  `DATABASE_URL` is for the API's requests and for scripts; on Supabase it is the transaction pooler, port 6543, so a connection holds a server connection only while a transaction runs.
  `DIRECT_DATABASE_URL` is for pg-boss and `npm run db:migrate`; on Supabase it is the direct connection (`db.<ref>.supabase.co:5432`), or the session pooler (port 5432) on networks that only have IPv4.
  Without `DIRECT_DATABASE_URL` both use `DATABASE_URL`, which is right for the local database; the API and the migration refuse to start when that would put jobs or migrations on the transaction pooler.
  pg-boss would work on the transaction pooler, but it is long-lived, and keeping it on its own connection leaves room to turn on `LISTEN` later.
- **Pool settings** (`poolConfig` in `apps/api/src/db/client.ts`):
  - Sizes: the API pool `DATABASE_POOL_MAX` (default 10), pg-boss `JOBS_POOL_MAX` (default 3). `npm run dev` uses 5 and 2.
    With several API instances, size the API pool near `pool_size / instances x 1.5` (the transaction pooler queues the rest), and turn workers off (`JOBS_WORKERS=false`) on all but one or two, so instances times `JOBS_POOL_MAX` stays within the direct connection's limit.
  - A request waits at most 10 seconds for a connection (`connectionTimeoutMillis`), then fails.
  - Idle connections close after 15 seconds, and TCP keep-alive is on.
  - Queries are abandoned on our side after 60 seconds (`query_timeout`).
  - Each pool names itself (`pmis-api`, `pmis-jobs`) for `pg_stat_activity` on direct connections; behind the pooler the server sees the pooler's own connections.
  - Errors on idle connections are logged, not thrown.
- **No prepared statements by name.**
  The transaction pooler does not support them.
  Never call Drizzle's `.prepare(name)` or pass `name` to node-postgres queries.
- **Server timeouts on the role**, because startup parameters may not pass through the pooler.
  On Supabase run once per database: `alter role postgres set statement_timeout = '60s'; alter role postgres set idle_in_transaction_session_timeout = '60s';`.
- **503 when the database has no connection.**
  `DatabaseUnavailableFilter` answers a full pool, a full pooler or a server that takes no more connections with 503, `Retry-After: 5` and `reason: database_unavailable`.
  The request did nothing, so the client may try again; nothing retries in the middle of a query.
  Network errors are not mapped: object storage raises them too, and an unreachable database is an outage.
- **Health.**
  `GET /api/v1/health` is public and answers 200 when `select 1` works and 503 when it does not, with the pool's open, idle and waiting connections and its limit, and no host or setting.

## Consequences

- A dev API and its restarts fit within the pooler, and a full pool fails fast with a clear 503 instead of hanging or a bare 500.
- Every transaction holds a server connection for its whole length, including time spent waiting on an advisory lock (imports serialise per entity), so transactions must stay short.
- Code that needs session state (a `SET` for one request, `LISTEN`, a temporary table across statements) cannot run on `DATABASE_URL`; it needs the direct connection.
- Finding who holds sessions: `select usename, application_name, client_addr, state, backend_start, state_change from pg_stat_activity where datname = current_database() order by backend_start;`, and the Client Connections chart in the Supabase dashboard.
- For a single long-running production server that can reach the direct connection, the whole API may use it instead of the transaction pooler; the transaction pooler stays the choice for development on IPv4 and for several instances.
- Not done yet: wide `Promise.all` fan-out in services is not capped, so one request can take several connections at once.
