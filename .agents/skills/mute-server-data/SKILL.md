---
name: mute-server-data
description: Write or change a Mute server module, its routes, its SQL or its schema. Use for anything under src/server that reads or writes the database.
---

# Server modules and data

A module here is a service factory: `createX({ pool, ownerId, ... })` returning methods plus
`registerRoutes(app)` (`src/server/tasks.ts`, `vault.ts`). It owns its tables, and nothing reaches
into another module's pool.

## Owner scope

Every query carries `owner_id = $n`. There is no row-level security, so a query without it is a
cross-owner read waiting for the first second owner. A join is not an exception.

## Schema

There are no migrations. Each module creates what it needs in its own `initialize()`, with
`CREATE TABLE IF NOT EXISTS` and `ALTER TABLE ... ADD COLUMN IF NOT EXISTS` (`src/server/db.ts:67`,
`tasks.ts` `initialize`). A column added anywhere must be added there too, or a fresh database
differs from yours and only the job that runs with a database finds out.

## Transactions and side effects

`transaction(fn, pool)` (`src/server/transaction.ts:35`) for anything with more than one statement.
Anything outside the database — a refresh, an analytics event, a queued turn — goes in
`afterCommit(client, callback)` (`transaction.ts:25`). Called directly inside the transaction it
fires on a rollback, which is how a cancelled action gets counted as done.

A write that belongs to a live turn goes through `withTurnLock(turnId, fn, client)`
(`src/server/thread.ts:579`): it is fenced by the turn lease, so a Stop or an expired lease refuses
the write instead of racing it.

## Cancellation

Stopping work is a scope, not a flag: `cancelTurns(client, threadId, scope)` (`thread.ts:1333`)
takes a session, `background`, or the prefix of a source id. Any new kind of work needs a scope that
reaches it, or Stop is a button that does nothing.

## Errors

Keep the service's own reason, status and detail; `failure(message, statusCode)` for a refusal the
owner can act on. Never replace a specific cause with a generic warning, and never infer billing
from a quota error.

## Before the pull request

- The module's own test, and the database test with `TEST_DATABASE_URL` set, not only skipped.
- A new route is owner-scoped, and named in `docs/src/content/docs/trust/security-model.md` if it is
  reachable without the owner key.
