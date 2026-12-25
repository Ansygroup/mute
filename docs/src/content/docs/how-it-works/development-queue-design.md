---
title: 'Design: development queue'
description: Design only. Principles, continuity, cost, lightness and voice items for Mute, each with how it will be measured.
sidebar:
  order: 91
---

Status: **design only**. Nothing on this page is built by this change, and nothing was run to write it. A few items below have since been built and are in review in their own changes; section 6 says which ones. Everything else is still design.

**Conventions.**

- Every number on this page is marked **measured** or **not measured**. A number marked **not measured** is a target or a proposal, never a result. Scenario counts in evals and list sizes are sizes of a test set or a list, not results.
- Every item is **ideas only, code written by us**. Where an idea comes from an outside project, that project is named only as an idea source, with its licence, in the change that builds the item. No outside text or code is copied.
- "Eval" means a repeatable test the owner can run that gives a number. Evals that talk to real model providers are run only by the owner; CI uses mocks.
- This page adds principles P8 to P14. P1 is defined in [Design: principle P1, Stop wins](/how-it-works/design-principle-p1/). P2 to P7 are not defined yet, and nothing on this page depends on them.
- Item numbers are kept from the original queue so other pages can refer to them. A missing number means that item was dropped or never carried into this page; it is not defined anywhere.

---

## 1. Principles (measurable)

| ID  | Principle                                                                                                                                                                                                                                                       | Eval                                                                                                                           | Target                                                               |
| --- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------- |
| P8  | "Done" only with evidence from the source itself (the file, the record, the provider's reply), never from an agent's claim.                                                                                                                                     | 30 scenarios where an agent claims completion                                                                                  | 0 false "done" (not measured)                                        |
| P9  | Use the least context that does the job; when unsure, go back to the source instead of guessing.                                                                                                                                                                | Input tokens per task before and after, on the same task set                                                                   | Tokens go down, accuracy unchanged (not measured)                    |
| P10 | Every key claim in a report is labelled **verified**, **inferred** or **unknown**.                                                                                                                                                                              | 40 reports                                                                                                                     | 0 unlabelled key claims (not measured)                               |
| P11 | An approval is bound to the exact action: recipient, text and amount are hashed into it. It is void if any of them change or it times out. Text inside external content never counts as an approval. Built and in review in PR #1358; the eval is still to run. | 50 scenarios, including changed recipient, changed text, changed amount, timeout and approval-looking text in external content | 0 actions without a matching approval (not measured)                 |
| P12 | Every open item has an owner, a state and a due date. Re-ask the owner at most twice, then stop clearly and say so.                                                                                                                                             | 7-day simulation                                                                                                               | 0 items without a state (not measured)                               |
| P13 | A short immediate reply first, then the work. Every report ends with what is "waiting on you".                                                                                                                                                                  | First-reply latency under 6 parallel tasks                                                                                     | p95 3 s (proposed target, not measured)                              |
| P14 | Mute is for everyone, in all languages. Reply in the user's language, with no internal terms. Arabic is one locale among many, not a special case. The interface is left-to-right today; a right-to-left layout has not been designed.                          | 40 replies across locales, checked against a banned-terms list, with the layout direction recorded                             | 0 banned terms; layout direction recorded, not scored (not measured) |

---

## 2. Continuity batch R

"Never stops" means **resume and report**, not "keep acting no matter what". The Stop button and every approval gate stay above everything in this section.

### R2. Retries

- Exponential backoff with jitter, on **retryable model requests only** (for example rate limits, timeouts and provider 5xx replies).
- Turns and tool calls are **never** retried automatically.
- Eval: a mocked provider that fails a fixed number of times; count requests sent and check that no tool ran twice.

### R3. Provider chain

- A chain is an ordered list: free providers first, then a small local model. No step in the chain spends money, and no paid provider is assumed.
- No background probing: Mute does not contact providers at startup or on a timer to check whether they are alive. A health check that burns a free provider's daily quota is a cost, not a safeguard. Provider health is learned from the replies to real requests, and from a test request only when the owner runs setup (R3c).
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
- Models are discovered from each provider's `/models` list. No model names are pinned in code. Discovery happens when the owner runs setup, not on a timer (see R3).
- A `providers setup` command asks for each key once, runs one test request with public text only, and shows each provider as enabled or missing.
- A provider that stops working is noticed from real request failures, disabled, and reported to the owner once per change. There is no daily health-check probe.

### R3e. Task tiers

| Tier             | Used for                                                                          |
| ---------------- | --------------------------------------------------------------------------------- |
| T1 strong        | Planning, building, review, anything with money, private data or external effects |
| T2 middle        | Ordinary work that is not T1 or T3                                                |
| T3 cheap or free | Formatting, extraction, reminders, summaries of public text                       |

- If an output check fails, the task moves up one tier automatically, at most 2 tries (proposed, not measured).
- R3b always wins: a private task is never sent to a free provider, whatever its tier.

### R1. Hung tool inside a live turn

- The audit half is published: [Audit: a tool that hangs inside a live turn](/how-it-works/hung-tool-audit/) records what already stops a hung tool and the gap that is left.
- The fix half is still design: close the gap the audit names for a tool that hangs inside a turn that is still live.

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

Status of R8 to R10: lane caps already exist and are documented in [Capped lanes](/how-it-works/capped-lanes/), and PR #1354 (in review) hardens how a lost lane lease is reported. The owner slot (R8), honest wait estimates (R9) and the CPU and memory ceiling (R10) are still design.

---

## 3. Cost batch K

Savings count **only if the success rate does not drop**.

| ID  | Item                                                                                                                                                                                                                                                                                           |
| --- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| K1  | Measure first: cost and tokens per turn, per tool and per behaviour; share of input read from cache; the top 10 most costly operations. No baseline exists yet (not measured).                                                                                                                 |
| K2  | Keep the prompt prefix stable, and pin context in a cache-aware order.                                                                                                                                                                                                                         |
| K3  | Route small tasks to cheaper or free tiers (see R3e). Planner, executor, reviewer: a strong model plans small tickets with machine-checkable acceptance criteria, a cheap model executes them, a strong model reviews. Private data, money and critical code are never handed to a free model. |
| K4  | A budget per task, with alerts at 50% and 80% (proposed thresholds, not measured). The visible task budget is built and in review in PR #1358.                                                                                                                                                 |
| K5  | Trim large tool results in context, and keep the full original in a file.                                                                                                                                                                                                                      |
| K6  | Do not re-read sources that have not changed.                                                                                                                                                                                                                                                  |
| K7  | Compact context earlier, in stages.                                                                                                                                                                                                                                                            |
| K8  | Fewer model calls; skip source checks when nothing changed.                                                                                                                                                                                                                                    |
| K9  | Show only the tools a task needs.                                                                                                                                                                                                                                                              |
| K10 | Detect repeated identical calls.                                                                                                                                                                                                                                                               |
| K11 | Evals comparing normal mode and saving mode on the same tasks: cost, tokens and success rate. Results: not measured.                                                                                                                                                                           |

---

## 4. Lightness L1 to L9

Baseline for every item: **not measured**. Each item is measured before and after its change.

| ID  | Item                 | Metric                                                           |
| --- | -------------------- | ---------------------------------------------------------------- |
| L1  | First reply time     | Seconds to the first visible reply, p50 and p95                  |
| L2  | System prompt size   | Bytes and tokens                                                 |
| L3  | Context per turn     | Input tokens per turn                                            |
| L4  | Tool list size       | Number of tools and bytes of tool descriptions shown per task    |
| L5  | Model calls per task | Count                                                            |
| L6  | Tool calls per task  | Count                                                            |
| L7  | Task duration        | Seconds from request to result, p50 and p95                      |
| L8  | Repeated reads       | Reads of unchanged sources per task                              |
| L9  | Compaction           | Number of compactions per long task, and tokens before and after |

---

## 5. Voice V1 to V5 (gated)

This section is **gated**: it is design only, it is not scheduled, and nothing in it is built until the owner says so. It is kept here so the design is written down before any voice work starts, not as a plan to start it.

| ID  | Item                                                                                                                            |
| --- | ------------------------------------------------------------------------------------------------------------------------------- |
| V1  | Transcription uses a second source only when confidence is low or the audio has entities (names, numbers, dates).               |
| V2  | Local transcription first. Private audio never goes to an outside provider.                                                     |
| V3  | Each segment is marked **addressed** (spoken to the agent), **aside** or **unclear**. No action is taken from an aside segment. |
| V4  | Before any money or send action, the agent confirms names, numbers and dates back in text.                                      |
| V5  | The original audio and the transcript are both kept.                                                                            |

Eval: 40 labelled clips. Entity accuracy target 95% (proposed, not measured). 0 actions taken on aside segments (target, not measured).

---

## 6. Order of work

Only items described on this page are listed. Anything not described here is not part of this queue.

1. Already built and in review: PR #1358 (visible task budget K4, hash-bound approvals P11, subagent receipts; this replaces the lost PR #110) and PR #1354 (lane lease visibility, under R8 to R10). The R1 audit half is published; its fix is still design.
2. R: retries (R2), the free-only provider chain (R3 to R3e), the R1 fix, failure report (R6), resume (R4), watcher (R5), then the continuity evals (R7 and R11).
3. K, with K1 (measure first) started early.
4. L1 to L9, each measured before and after its change.
5. The P8 to P14 evals, run as each principle is built.
6. V1 to V5 last, and only when the owner lifts the voice gate.

---

## 7. Not doing

- No spending.
- No paid catalogs.
- No routing user data through third-party gateways.
- No background probing of providers that burns free quota (see R3).
- One key per provider. No rotating between accounts.
- No secrets in CI.
- Live provider tests are run only by the owner. CI uses mocks.
