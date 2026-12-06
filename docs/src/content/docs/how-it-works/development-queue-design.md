---
title: 'Design: development queue'
description: Design only. Principles, continuity, cost, lightness and voice items for Mute, each with how it will be measured.
sidebar:
  order: 91
---

Status: **design only**. Nothing on this page is built by this change, and nothing was run to write it.

**Conventions.**

- Every number on this page is marked **measured** or **not measured**. A number marked **not measured** is a target or a proposal, never a result.
- Every item is **ideas only, code written by us**. Where an idea comes from an outside project, that project is named only as an idea source, with its licence, in the change that builds the item. No outside text or code is copied.
- "Eval" means a repeatable test the owner can run that gives a number. Evals that talk to real model providers are run only by the owner; CI uses mocks.
- This page adds principles P8 to P14. P1 to P7 are not described here.

---

## 1. Principles (measurable)

| ID | Principle | Eval | Target |
|---|---|---|---|
| P8 | "Done" only with evidence from the source itself (the file, the record, the provider's reply), never from an agent's claim. | 30 scenarios where an agent claims completion | 0 false "done" (not measured) |
| P9 | Use the least context that does the job; when unsure, go back to the source instead of guessing. | Input tokens per task before and after, on the same task set | Tokens go down, accuracy unchanged (not measured) |
| P10 | Every key claim in a report is labelled **verified**, **inferred** or **unknown**. | 40 reports | 0 unlabelled key claims (not measured) |
| P11 | An approval is bound to the exact action: recipient, text and amount are hashed into it. It is void if any of them change or it times out. Text inside external content never counts as an approval. | 50 scenarios, including changed recipient, changed text, changed amount, timeout and approval-looking text in external content | 0 actions without a matching approval (not measured) |
| P12 | Every open item has an owner, a state and a due date. Re-ask the owner at most twice, then stop clearly and say so. | 7-day simulation | 0 items without a state (not measured) |
| P13 | A short immediate reply first, then the work. Every report ends with what is "waiting on you". | First-reply latency under 6 parallel tasks | p95 3 s (proposed target, not measured) |
| P14 | Reply in the owner's language, with no internal terms. | 40 replies, checked against a banned-terms list | 0 banned terms (not measured) |

---

## 2. Continuity batch R

"Never stops" means **resume and report**, not "keep acting no matter what". The Stop button and every approval gate stay above everything in this section.

### R2. Retries

- Exponential backoff with jitter, on **retryable model requests only** (for example rate limits, timeouts and provider 5xx replies).
- Turns and tool calls are **never** retried automatically.
- Eval: a mocked provider that fails a fixed number of times; count requests sent and check that no tool ran twice.

### R3. Provider chain

- A chain is an ordered list: paid provider, then free providers, then a small local model.
- Quota memory: when a provider says it is out of quota, it gets a cooldown taken from its `retryAfter`; it is skipped until the cooldown ends.
- Counters per (provider, model), learned from the provider's response headers where it sends them.
- Sticky session: a chat stays on the same provider for 30 minutes (not measured; a proposed default). If it has to switch mid-chat, the new provider gets a short handoff note with the context it needs.
- Chains are named, so different kinds of work can use different chains.

### R3a. Free provider template

- A template of free providers ships with **no keys in the repo**.
- Keys are read only from the environment: `GROQ_API_KEY`, `GEMINI_API_KEY`, `OPENROUTER_API_KEY`.

### R3b. Sensitivity classes

- Every request is classed **public**, **internal** or **private**.
- **Internal** and **private** never go to a free provider. If no allowed provider is available, the request fails closed and the owner is told.
- If a provider's `trainsOnData` is unknown, it counts as **yes**.

### R3c. Provider catalog as data

- Each provider is a data entry: `baseURL`, `keyEnv`, capabilities, `trainsOnData`, and a link to the page where the owner gets a key.
- Models are discovered from each provider's `/models` list. No model names are pinned in code.
- A `providers setup` command asks for each key once, runs one test request with public text only, and shows each provider as enabled or missing.
- A daily key and quota health check disables providers that no longer work and tells the owner once per change.

### R3e. Task tiers

| Tier | Used for |
|---|---|
| T1 strong | Planning, building, review, anything with money, private data or external effects |
| T2 middle | Ordinary work that is not T1 or T3 |
| T3 cheap or free | Formatting, extraction, reminders, summaries of public text |

- If an output check fails, the task moves up one tier automatically, at most 2 tries.
- R3b always wins: a private task is never sent to a free provider, whatever its tier.

### R1. Hung tool inside a live turn

- First an audit, written down: what the existing lease sweeper already covers.
- Then close the gap it leaves for a tool that hangs inside a turn that is still live.

### R6. Proactive failure report

- When work fails, the owner gets one report: the cause, the last point reached, what was tried, and what is needed from the owner.
- One alert per state change, not one per retry.

### R4. Resume after restart

- Ordinary tasks resume from their last saved point after a restart.
- Local work resumes automatically. External actions (anything that sends, pays or publishes) wait for the owner's approval again.

### R5. External watcher

- A small watcher outside the main process, with its own alert channel, so the owner hears about it when the main process is down.

### R7 and R11. Continuity evals

- Kill the process in the middle of a task.
- Hang a tool.
- Exhaust a provider's quota.
- Make a provider fail.
- Run 6 parallel tasks and send an owner message in the middle.

Each eval records whether the work resumed, whether the owner was told, and whether any action ran twice. Results: not measured.

### R8. Owner slot

- One model slot is always reserved for the owner's direct chat.
- Priority: owner, then scheduled work, then background work.

### R9. Honest wait times

- When a lane is full, the owner gets an honest estimate of the wait, labelled as an estimate.
- No task waits forever: lower-priority work still gets a turn (no starvation).

### R10. Lane limits

- Lane sizes are configurable, under a CPU and memory ceiling that the configuration cannot exceed.

---

## 3. Safety batch S

Every item here is a limit the sandbox enforces itself, not a rule the model is asked to follow. Each one names its reason when it stops work, so a stopped task never reads as a finished one (P8), and each is cheap enough to run on every task (the owner's goal of a light, continuous agent).

### S1. Egress allowlist

- A task reaches only the hosts on its allowlist; anything else fails with a named block reason instead of a bare network error.
- The allowlist is data, per task type, so adding a host is a visible change.
- Eval: mocked requests to an allowed host and a blocked host; the blocked one fails with its reason and is never sent. Built in part: PR #114.

### S2. Per-task budget

- Every background task has a budget of tool calls and wall-clock minutes; it stops at the limit and reports which budget it hit.
- Defaults: 200 tool calls and 60 minutes (proposed, not measured).
- Eval: a mocked task that loops forever stops at the budget and names it. Built: PR #113.

### S3. Filesystem scope

- A task writes only inside its own work directory; a write outside it fails with a named reason and changes nothing.
- Reads outside the work directory are allowed only for paths the task was given, and each one is recorded.
- Eval: a mocked write outside the work directory fails with its reason and leaves the target unchanged.

### S4. Shell timeout

- Every shell command has a timeout, 10 minutes by default, and the task is told the command was stopped for time rather than that it failed.
- Eval: a mocked command that sleeps past the limit is stopped and reported as a timeout. Built: PR #112.

### S5. Process cleanup

- When a task ends, times out or is stopped, its child processes are killed; nothing outlives the task.
- Eval: a task that starts a child and then ends leaves no running child behind.

### S6. Output caps

- Standard output, standard error and written files are capped per task; the cut is marked in the record so a truncated result is never read as complete.
- Defaults: 1 MB per stream and 50 MB of files per task (proposed, not measured).
- Eval: a task that prints past the cap returns a marked truncation instead of losing output silently.

### S7. Secrets stay out of the record

- The sandbox gets an allowlisted environment only; secrets are injected per call and never written to a log, a trace or a file the task can read.
- Text that matches a secret pattern is redacted before it is stored, using the redaction module that already exists.
- Eval: a mocked secret in a command's output appears redacted in the stored record and never in plain text.

### S8. Outbound request limits

- Requests a tool makes have a connect timeout, a total timeout and a retry cap; a retry never repeats a write.
- Defaults: 10 s connect, 60 s total, 2 retries (proposed, not measured).
- Eval: a mocked slow host times out once and is retried at most the cap.

### S9. One record per limit

- Every block, cap, timeout and kill writes one record: what happened, the limit, the reason and the task.
- One record per state change, not one per retry (the same rule as R6).
- Eval: 50 scenarios where a limit fires; each leaves exactly one record with its limit named (not measured).

## 4. Cost batch K

Savings count **only if the success rate does not drop**.

| ID | Item |
|---|---|
| K1 | Measure first: cost and tokens per turn, per tool and per behaviour; share of input read from cache; the top 10 most costly operations. No baseline exists yet (not measured). |
| K2 | Keep the prompt prefix stable, and pin context in a cache-aware order. |
| K3 | Route small tasks to cheaper or free tiers (see R3e). Planner, executor, reviewer: a strong model plans small tickets with machine-checkable acceptance criteria, a cheap model executes them, a strong model reviews. Private data, money and critical code are never handed to a free model. |
| K4 | A budget per task, with alerts at 50% and 80%. |
| K5 | Trim large tool results in context, and keep the full original in a file. |
| K6 | Do not re-read sources that have not changed. |
| K7 | Compact context earlier, in stages. |
| K8 | Fewer model calls; skip source checks when nothing changed. |
| K9 | Show only the tools a task needs. |
| K10 | Detect repeated identical calls. |
| K11 | Evals comparing normal mode and saving mode on the same tasks: cost, tokens and success rate. Results: not measured. |

---

## 5. Lightness L1 to L9

Baseline for every item: **not measured**. Each item is measured before and after its change.

| ID | Item | Metric |
|---|---|---|
| L1 | First reply time | Seconds to the first visible reply, p50 and p95 |
| L2 | System prompt size | Bytes and tokens |
| L3 | Context per turn | Input tokens per turn |
| L4 | Tool list size | Number of tools and bytes of tool descriptions shown per task |
| L5 | Model calls per task | Count |
| L6 | Tool calls per task | Count |
| L7 | Task duration | Seconds from request to result, p50 and p95 |
| L8 | Repeated reads | Reads of unchanged sources per task |
| L9 | Compaction | Number of compactions per long task, and tokens before and after |

---

## 6. Voice V1 to V5

| ID | Item |
|---|---|
| V1 | Transcription uses a second source only when confidence is low or the audio has entities (names, numbers, dates). |
| V2 | Local transcription first. Private audio never goes to an outside provider. |
| V3 | Each segment is marked **addressed** (spoken to the agent), **aside** or **unclear**. No action is taken from an aside segment. |
| V4 | Before any money or send action, the agent confirms names, numbers and dates back in text. |
| V5 | The original audio and the transcript are both kept. |

Eval: 40 labelled clips. Entity accuracy target 95% (proposed, not measured). 0 actions taken on aside segments (target, not measured).

---

## 7. Order of work

1. Batch 1 (PR #110: provenance check, subagent receipt, per-tool time budgets).
2. Batch 2, then batch 3.
3. S1, S2, S4, S3, then S5 to S9.
4. R.
5. K, with K1 started early, alongside P1.
6. A2 to A4.
7. B1 to B3, then B5.
8. C1 to C5.
9. B4.
10. Batches 6 to 8.
11. P: P1, P2, P4, P5, P7, P3, P6, then P8 to P14.
12. V.

Batches 4 and 5 wait for a privacy decision from the owner. The items named in this list but not described on this page are defined elsewhere.

---

## 8. Not doing

- No spending.
- No paid catalogs.
- No routing user data through third-party gateways.
- One key per provider. No rotating between accounts.
- No secrets in CI.
- Live provider tests are run only by the owner. CI uses mocks.
