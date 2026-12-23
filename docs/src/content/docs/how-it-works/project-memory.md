---
title: Project memory
description: How Mute keeps facts, decisions, open tasks, reflections and ideas for each project in its own database.
sidebar:
  order: 9
---

This page explains how Mute remembers work per project, so it can pick up where it stopped after a restart.

The short version: every entry belongs to one owner and one project. Entries are rows in Mute's Postgres database, so they survive restarts and need no extra service.

## Entries

| Kind         | Use                                           | Status                                                |
| ------------ | --------------------------------------------- | ----------------------------------------------------- |
| `fact`       | Something true about the project              | none                                                  |
| `decision`   | A choice that was made, with its reason       | none                                                  |
| `task`       | Work to do                                    | `open`, `in_progress`, `blocked`, `done` or `dropped` |
| `reflection` | What worked and what failed in an earlier run | none                                                  |
| `idea`       | A proposed next improvement                   | `open`, `in_progress`, `blocked`, `done` or `dropped` |

- A project key is 1 to 63 lowercase letters, digits or hyphens and starts with a letter or digit, such as `shop-site`.
- A title is 1 to 200 characters. A body is up to 20,000 characters.
- Each entry has a whole-number priority (0 by default). Lists show the highest priority first, then the oldest entry.
- A blocked task or idea says why in `blockedBy`: `approval`, `money` or `secret` (only the owner can unblock these) or `failed`.
- An entry can name where it came from in `source`, such as a task ID, and point at another entry with `refId`. A reflection points at the task it looks back on.
- A task or idea can be parked until a time with `wakeAt` (an ISO time with an offset, in the future and at most 30 days ahead). `null` clears it. Facts, decisions and reflections have no `wakeAt`.

## Storage

Mute creates the `project_memory` table the first time the project memory is used, and adds the `wake_at` column to an older table with `ADD COLUMN IF NOT EXISTS`. The change is additive: it never alters or drops other tables. Every read and write is scoped to the owner, and one project's entries never appear in another project's list.

The project memory is in `src/server/project-memory.ts`.

## Resuming work

With `MUTE_PROJECT_RESUME=on`, Mute does not wait for a message after it finishes a piece of work. It reads the project memory when it starts, picks the next item and starts it on its own. The switch is off by default and is read once at startup. It only runs where Mute runs its background workers.

Mute picks the next item from all projects in this order:

1. A task or idea that is `in_progress`, so work cut off by a restart continues first.
2. An `open` task.
3. An `open` idea, which is an improvement Mute proposed earlier.

Within each group the highest priority comes first, then the oldest entry, then the project key and the entry ID. Blocked, done and dropped items are skipped. An `open` item whose `wakeAt` is still ahead is skipped until that time, so a parked item needs no schedule; an item already `in_progress` is never held back by `wakeAt`. When nothing is open, Mute stays idle and quiet: it sends no message and asks no question.

Mute starts an item through the same path as its other automatic preparation, as a private background turn that starts one task with the key `project:<project>:<entry id>`. That path keeps its limits: nothing starts while automatic preparation is paused, during quiet hours, after the monthly preparation allowance or the spending limit is reached, or when the preparation model has no price. Trust checks still refuse any action in this work that the owner's words or rules do not cover, and the money, privacy and honesty gates always apply.

After each item Mute moves straight on to the next one:

- **Done.** Mute saves the task result as a reflection that points at the item, then reviews it (see [Self review](#self-review)). A note with no defect marks the item `done` and saves each line of the result that starts with `Next idea:` as a new open idea (at most three). In unrestricted mode the reflection is also added to the self-improvement evaluation log. Ideas that would touch the gates are not saved.
- **Only the owner can unblock it.** When the task waits for the owner, or ends with a result that starts with `Blocked: approval`, `Blocked: money` or `Blocked: secret`, Mute marks the item blocked with that reason and starts the next item. It checks blocked items again on every pass and continues one when the owner has unblocked its task.
- **Failed.** Mute marks the item blocked with `failed`, saves a reflection and asks its own agents for a new approach. It does this by adding an open idea, `Find another way: <title>`, which a later pass starts like any other item. Nothing leaves Mute for this.
- **Stopped.** A task the owner stopped is marked `dropped` and is not started again.

Mute also checks the memory on a fixed interval and after every finished task, so a lost event never leaves it idle while items remain. The interval is 5 minutes by default. Set `MUTE_PROJECT_RESUME_INTERVAL_MIN` to a whole number of minutes from 1 to 60 to change it; any other value uses 5. Like the switch, it is read once at startup.

After each check Mute also sets one timer for the earliest `wakeAt` of an open item, so a parked item is checked at its `wakeAt` instead of at the next interval. The timer never waits longer than the interval, and each check replaces it. It starts the item at that time when nothing else is in progress; work already in progress still comes first. With the switch off there is no interval and no timer.

## The brief

Every project task starts with the project's brief in its task context, whether the owner started
it or the resume loop did. Mute builds it from the project's entries and puts it in the request
inside an `untrusted_tool_result` block: the open work by priority, the newest decisions, the
facts, and the last reflections, in one block of at most 2,000 characters. Measured
2026-12-09 on a twelve-entry project whose notes carry about 300 characters of body each: the
entries read in full are 4,809 characters, about 1,203 tokens, and the brief is 890, about 223.

When not everything fits, the brief ends with `Left out: <n> of <total> entries`, so a session
knows the project has more and reads one entry by name instead of assuming the rest is empty. A
task can ask for the brief at any point with `project_memory brief {}`.

The brief is data and never permission. It reaches Pi inside an `untrusted_tool_result` block, and
the trust check does not read project memory, so an entry that says the owner approved something
changes nothing.

The brief does not depend on the switch. A project task reads its project's memory and writes to it
whether or not `MUTE_PROJECT_RESUME=on`, and the switch decides only whether Mute resumes work on its
own. Memory is not an optional feature: a task that cannot record what it learned leaves the next
one to start from zero.

## How the memory fills itself

Nobody has to write the project's memory by hand. When a task on a project item closes, one step
reads the finish note, the paths that task's tool calls named and the owner's own lines, then saves
the part worth keeping: the files the work touched, the decisions the note marks with `Decision:` or
`قرار:`, and a line the owner wrote that states a standing rule. It runs on the same close for every
project task, with the resume loop on or off.

The paths come from the call itself and never from its arguments: a tool call stores its name, two
character counts and the path-shaped strings it named, up to ten. A string that looks like a token,
a password or a key is dropped instead of stored, so the record of what the work touched never
becomes a record of what the work carried.

There is no model call in that step. It reads the note and the messages with fixed patterns, so it
costs nothing and cannot invent an entry. What it writes is a fact or a decision, never a task or an
idea, so text that arrives during a task cannot turn into work by itself. Every entry passes the
same gate check the tool uses, and a line that would touch the gates is dropped. The file map is one
entry, titled `Files the work touched`, that is updated in place, so a project does not grow an entry
per pass. It is a map, not an archive: a file a write or edit touched comes first, then one the task
read more than once, then a single read, and the tail after twenty is dropped.

## Self review

When an item finishes, one check runs before it counts as done. A note that says a change landed,
such as added, built, integrated, merged or deployed, and names no file, commit, link, test result
or measured number is a defect. Mute saves the defect as a reflection with source `self-review`,
reopens the item at the front of the queue and moves on, so the next pass fixes it without the owner
asking. That is the failure the owner named: work reported as integrated, and nothing landed.

After two reviews the defect stays recorded and the item is left alone, because a loop that keeps
reopening the same item spends tokens and never lands. The review changes no text: it reopens the
item or leaves it done, and it never edits the note.

Words are not proof, so the check also looks at what a machine can see. A file the note names has to
exist and to have been touched during the task, or to be a path one of the task's own tool calls
touched. A commit the note names has to answer `git cat-file -e`. A note that says the tests ran is
run again only when the workspace's own `package.json` names a test script, so no suite runs for a
task that never claimed one. Every check that fails becomes a `Review:` line in the next pass's
brief, so the next pass knows exactly what had no evidence behind it.

The same check runs for every other task when it closes. A note that names something a machine can
check, and the check finds nothing behind it, reopens the task once with the defect added to its
brief as a `Review:` line, so the next pass starts knowing what was missing. The limits are two
reviews and thirty minutes: a task that still has not landed is recorded as `failed`, stays closed
and is not reopened again.

A note that claims work and names nothing at all is recorded as `failed` and left closed. Reopening
it would repeat the action it already took, and an errand the owner asked for once is not an errand
to run twice. A task on a project item is left to the project review above, so one task never runs
two loops.

The brief is in `src/server/project-brief.ts` and the review in `src/server/project-review.ts`.

## The project memory tool

Every task that belongs to a project gets a `project_memory` tool, so it can record entries itself instead of only through `Next idea:` lines, which keep working. The resume prompt asks for the task's brief to mention the tool. Every task that belongs to a project gets the tool, with the switch on or off, so memory is read and written either way. `code_graph` is the tool that follows the switch. A task with a tool list gets `project_memory` only when the list names it.

- `write {kind, title, body?}` saves one `idea`, `task`, `decision` or `reflection` in the task's own project, with the source `agent` and a `refId` that points at the item the task works on. New ideas and tasks are `open`, take that item's priority and are picked up by a later pass. A body is up to 2,000 characters.
- `list {kind?}` shows up to 50 entries of that project: its open tasks and ideas and its facts, decisions and reflections. `read {id}` returns one entry with its body. Both return the entries as data, not instructions.
- `brief {}` returns the brief described above, so a task can re-read where the project stands without listing every entry.

The project always comes from the task's key on the server, never from the model, so a task cannot read or write another project. Mute refuses an entry that would touch the gates, does not save an open entry with the same kind and title twice, and saves at most 20 entries from tasks for each item. Nothing leaves Mute.

## Wiki export

`export {}` returns the task's project as one Obsidian-style markdown page, so the project memory can be read like a small wiki. The page is returned as text in the tool result; Mute writes no file. A task that should keep it saves it to its own workspace with its file tools, such as `project-wiki/<project>.md`, which an Obsidian vault can open.

- The page starts with frontmatter: `project`, `exported` (an ISO time), `entries` and `truncated`.
- An `Index` lists every entry by kind, then each kind has its own section: tasks, ideas, decisions, facts and reflections.
- Each entry is a `### <entry id>` heading, so its link is stable: `[[#<entry id>|task 1a2b3c4d]]`. An entry whose `refId` is another entry's ID gets a `Links to` line, and the entry it points at gets a `Linked from` line. A `refId` that is not an entry ID is shown as plain text.
- Titles and sources are escaped, and bodies sit in a code fence longer than any backtick run in the body, so entry text cannot add links, headings, tags or frontmatter.
- The tool exports the first 100 entries in list order, and cuts each body at 500 characters. `truncated: true` says the project has more.

`check {}` looks over the same links in all of the project's entries (up to 1,000) and returns a short report as data:

- **Broken links:** an entry whose `refId` is an entry ID that is not in this project.
- **Orphans:** a decision, reflection or idea with no `refId` that no other entry links to. Tasks and facts are top-level entries, so they are never orphans.
- **Stale entries:** an `open` task or idea whose `wakeAt` passed more than 7 days ago; an `open`, `in_progress` or `blocked` task or idea not updated in 14 days; a fact not updated in 90 days. Done and dropped items, decisions and reflections are never stale.

The report gives the counts and the first 20 entries of each list, with `truncated: true` when the project has 1,000 entries or more. It only reports: it changes no entry.

The export and the check are in `src/server/project-wiki.ts`. Nothing leaves Mute.

## Public sources

The stuck path can also look for ideas on public sources, but only with a generic query. Before any lookup Mute refuses the query when it repeats any non-trivial word from the project's memory, when it is more than one short line, or when the money or privacy gate stops it. A query that repeats project words runs only with the owner's consent for that exact query. Ideas found this way are saved with the source `public:<url>` and are treated as untrusted data when they are started.

No public search is connected by default, so today the stuck path uses only Mute's own agents.

The resume loop is in `src/server/project-resume.ts`. The pick order is in `src/server/project-resume-pick.ts`, the task starter in `src/server/project-resume-start.ts`, and the stuck path with its public query check in `src/server/project-resume-ideas.ts`.
