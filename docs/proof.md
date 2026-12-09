# What Mute measures, and what it does not

Every number on this page comes from a command that can be run again. Each one names the commit it was measured on, the machine, and the caveat that limits it. A number we have not measured is written **not measured** and stays that way until a command produces it. No number here is an estimate, an average of impressions, or a target.

Measured on `132160eed` (origin/main, 2026-12-09) on a 1 vCPU container, Node 22.23.5, with the repository's own `node_modules`.

## 1. Build health

| What                 | Value                                                         | Command                                                                           | Caveat                                                                                                         |
| -------------------- | ------------------------------------------------------------- | --------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| Type errors          | **0** in **893** files                                        | `node_modules/.bin/bun check --no-script`                                         | Bun's checker, not `tsc --noEmit`; `tsc` on this repository is killed by the OOM killer at 1 vCPU (see losses) |
| Type-check wall time | **3.6 s**                                                     | same, timed with `date +%s%N`                                                     | one run, one machine                                                                                           |
| Lint                 | **0 warnings, 0 errors** across **1611** files, **309** rules | `node_modules/.bin/oxlint`                                                        | oxlint only; the architecture, capability and guide-script checks are separate steps of `npm run lint`         |
| Lint wall time       | **5.6 s**                                                     | same, timed                                                                       | one run, one machine                                                                                           |
| Declared tests       | **1876** `test(`/`it(` declarations in **212** files          | `grep -rhoE "^\s*(test\|it)\(" tests/*.test.ts \| wc -l`                          | a static count of declarations, not a count of tests that ran                                                  |
| Source size          | **514** `.ts` files, **119,823** lines under `src/`           | `find src -name '*.ts' \| wc -l`, `find src -name '*.ts' -exec cat {} + \| wc -l` | lines, not statements; comments and blanks included                                                            |
| Skill catalog        | **90** skills, plus **4** core skills excluded                | `npx tsx scripts/skill-catalog.ts`                                                | the count is what this build's loader returns, not a directory listing                                         |

## 2. CI job durations

Forty recent workflow runs were sampled through the GitHub API; only jobs that finished `success` were counted, so the sample is censored at the slow end.

| Job       | n   | Mean  | 95% CI       | p50   | p95          | Max   |
| --------- | --- | ----- | ------------ | ----- | ------------ | ----- |
| `catalog` | 20  | 8 s   | ±1 s         | 8 s   | 12 s         | 14 s  |
| `fast`    | 6   | 35 s  | ±5 s         | 35 s  | 43 s         | 43 s  |
| `audio`   | 5   | 132 s | ±8 s         | 132 s | 142 s        | 142 s |
| `compose` | 4   | 357 s | ±53 s        | 343 s | 429 s        | 429 s |
| `check`   | 1   | 893 s | not measured | 893 s | not measured | 893 s |

The `check` job is the long one and the sample is a single run: **its distribution is not measured**. Treat 893 s as one observation, not a mean.

## 3. Not measured

These are the numbers a reader would most want and this page cannot give:

- **Answer accuracy against any baseline.** No eval harness, no judged task set, no comparison arm. Zero of these exist for Mute today.
- **Turn latency.** Not measured for a real conversation. The only timing evidence is CI job duration above.
- **Cost per task.** Not measured. The local model connection used for development is a free endpoint priced at 0 for input and output, so any cost number from it would be meaningless.
- **Reliability over a day.** A 24-hour continuous run has not been done. No uptime number exists.
- **Memory and context quality.** Retrieval, summarisation and recall accuracy: not measured.
- **Tool-selection accuracy.** Whether the model picks the right tool for a task: not measured.
- **Install time** on a clean machine: not measured.

## 4. Declared losses

A measurement page that only lists wins is a sales page. These are failures, with the date and where they happened:

- **A false green that reached main.** A merge script treated "no job is still running" as success instead of "every job reports success", and merged a commit whose checks were still queued. Fixed by requiring every job to report `success`; the rule now applies to every merge.
- **`tsc --noEmit` killed with no output.** On this container the root `tsconfig` check is OOM-killed: exit 137 with zero lines of output. An empty output read as "clean" is the same defect as a false green. The real typecheck here is `bun check --no-script`, and every check prints a count even when the count is zero.
- **A local check that could not see the failure CI saw.** `check:local` ran types and lint but not `format:check`, so it printed `clean` on a branch that failed CI on formatting (#483). Fixed in #484 by running the same format script CI runs.
- **Five branches built on a stale base.** Five branches carried 16 to 18 type errors each because they lacked files main had. They were closed and rebuilt from main rather than patched in place.
- **A wrong evidence report.** #477 carried evidence that did not match what the checks actually said. #479 is the corrected report; #477 is superseded.

## 5. Reproducing these numbers

```sh
git checkout 132160eed
node_modules/.bin/bun check --no-script          # type errors and file count
node_modules/.bin/oxlint                         # warnings, errors, file and rule count
grep -rhoE "^\s*(test|it)\(" tests/*.test.ts | wc -l
find src -name '*.ts' | wc -l
find src -name '*.ts' -exec cat {} + | wc -l
npx tsx scripts/skill-catalog.ts                 # the skill catalog this build loads
```

CI durations are read from the GitHub API (`/repos/Ansygroup/mute/actions/runs`, then each run's `jobs`), taking `started_at` and `completed_at` for jobs whose conclusion is `success`.

## Keeping this page current

A number here is stale the moment the commit it names stops being the tip of main. When a row is re-measured, change the commit, the value and the date together. When a row cannot be re-measured, write **not measured** rather than leaving an old value in place.

## The free tier counts the whole conversation, not the message

Measured 2026-12-09 on a build at `3dcdadba5`. A request whose new prompt was 1,880
characters failed with HTTP 413 and the provider's own text: "Prompt too long for
the free Classic API: 16,000 characters max (about 4,000 tokens), counting
messages and tools". The same prompt succeeded on a conversation with no history.

Recompute it by sending a message on any conversation whose stored messages plus
tool definitions exceed 16,000 characters: the turn fails with 413 and that
sentence, and the failure is recorded on the turn, not on the message.

What follows from the number: on this tier one conversation carries one task. A
conversation that keeps growing stops answering, so a long-running test has to be
a series of short conversations rather than one long one.

## The free provider serves one request per IP, and no client change removes that

Measured 2026-12-09. The anonymous tier answers one request at a time and refuses the
next while it considers the first still running: "Your previous request is still
running. The Classic API answers 1 request at a time per IP".

What the measurements say, in order:

- Before any change: 6 refusals in one window, on requests of 13,459 and 1,783
  characters. None of them was over the size budget; they collided.
- After serialising our own requests, so that only one is ever in flight: 9 refusals.
  The queue was working (waits of 314, 315 and 383 ms were logged) and the refusals
  did not fall.
- After adding a retry ladder of 2 s, 4 s, 8 s and 16 s: 11 refusals and 10 retries,
  every one of them on a 15,425-character request, which is under the 16,000-character
  cap. No reply arrived in 72.3 seconds.

The reading: the provider counts per IP and keeps a request marked as running past the
point where ours returned, so the wait belongs to the provider, not to us. This is a
limit of that provider, not a defect a queue can fix. What it means for design:

- Assume one request in flight per process, and design a long queue rather than
  parallel calls.
- A turn that fans out into a summarisation call, a memory call and the turn itself
  cannot run on this tier.
- A provider with a working key is the only way to run concurrent work; a queue is
  what keeps a single-agent path alive.

GitHub Models was the candidate for a second free path and cannot be used: no key for
it exists in the vault, and this repository already records that GitHub retired its
inference API on 2026-07-30 (`src/server/free-tier/providers.ts:22`). The Google AI
Studio free tier is not used: its terms allow training on what is submitted.

## Model calls per turn

The number that decides whether a turn can run on a provider that serves one request at
a time. Counted from the usage rows a turn writes, on 2026-12-09:

| Turn       | Model calls | What it was                                                      |
| ---------- | ----------- | ---------------------------------------------------------------- |
| `b99e573b` | 5           | the first turn that ever succeeded on the free endpoint          |
| `b2652ff5` | 28          | a turn that fought the one-request-at-a-time refusal and retried |

Recompute it with the usage rows for one turn:

```
select count(*) from model_usage where turn_id = '<turn id>';
```

**The target is 1.** A turn should be one model call. Today the minimum observed is 5:
the turn itself, a context summarisation before it, a memory recall, and the retries
that follow a refusal. On a provider that answers one request at a time those calls
queue behind each other and the turn either waits for all of them or fails, which is
what the 429 measurements above show.

The work this number sets, in the order it has to happen:

- Memory recall stops being a model call: a local text search returns rows that go
  into the system or user message with no generation step (`src/server/memory-recall.ts`).
- Summarisation stops running before the turn: it runs after the reply, in idle time,
  or when the context passes a set size, and it is the only call at that moment
  (`src/providers/pi/memory-curator.ts`).
- The counter itself is reported per turn, so a turn that takes more than one call
  says so instead of hiding it.
