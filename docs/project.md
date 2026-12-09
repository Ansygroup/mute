# Mute

Mute is the assistant that runs on your own server: it answers, runs tasks, uses tools, and
keeps working when the chat is closed. This page is the project's own record: what it is, where
it stands, what comes next, and the numbers that back it. Every number here comes from a run or
a test, never from an estimate; a number that was not measured says so.

## Where it stands

| Measured                    | Production                            | Development            | Where it came from                                 |
| --------------------------- | ------------------------------------- | ---------------------- | -------------------------------------------------- |
| Boot to ready               | 4,022 ms                              | 2,014 ms               | measure run 48088505500, `numbers-production.json` |
| Idle RSS after five minutes | 270,360 KB (264 MB)                   | 1,074,252 KB (1.05 GB) | same run                                           |
| File watchers at boot       | 0                                     | 326                    | same run, the handle probe                         |
| libuv handles at boot       | 30                                    | 393                    | same run                                           |
| A long attachment           | 92,520 to 12,880 tokens (86.1% less)  |                        | `scripts/attachment-read-measure.ts`               |
| A very long attachment      | 512,670 to 41,480 tokens (91.9% less) |                        | same script                                        |
| A PDF report                | 791 characters, about 198 tokens      |                        | `tests/workspace-pdf.test.ts`                      |

The development column runs the Vite bundler, which watches the files it serves; the production
column does not start it at all. Both stay inside the lines in
`.github/measure/baselines.json`, and a row outside its line is a defect, not a warning.

## What it does today

- Reads an attached text file or PDF from the workspace in process, with no computer and no
  shell tool, and can be asked for one section of a long file.
- Runs a task with tools, reports steps as it goes, and resumes after an interruption.
- Keeps a project's own memory (open work, decisions, facts, reflections) in Postgres and starts a
  resumed task with a brief of it, so the next session continues instead of beginning again.
- Reviews a finished item before it counts as done: a note that claims a change and names nothing
  that shows it reopens the item, twice at most, and the defect stays in the project's record.
- Measures itself on a GitHub Actions runner and records the row in `docs/measure.md`.

## What comes next

The owner's list, in his order. Each line is one pull request with its own tests and its own
measured number.

1. Skills: skill files with steps, a procedure and when to use them, read when needed rather
   than sent with every message.
2. Long memory built from conversations and files. A project's own memory and its brief are in;
   conversation and file memory are not.
3. Open requests stay recorded, come back on their own, and are chased until they close.
4. Parallel agents and delegation: a lead splits the work, each agent returns a report, the lead
   decides.
5. A box and a browser per agent, isolated.
6. Self review: it finds its own mistake, fixes it and reruns the work without being told. The
   project loop reviews a finished item; work outside a project is not reviewed yet.
7. Permissions and limits: money and privacy need the owner's approval, the rest stays open.
8. Providers and fallback: it rotates across free providers, a strong model for planning and a
   cheap one for small work.
9. Reads every file type: PDF, images, sheets, documents.
10. A periodic report every five minutes, money first, every project by name, real numbers.

## How it is checked

`pnpm check` (apps, typecheck, lint, format), the tests under `tests/`, and the `measure`
workflow, which records a production row and a development row against their baselines. A change
that cannot say what it improves, in which real task, at what weight cost and how it is measured
does not land.
