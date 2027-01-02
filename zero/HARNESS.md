# Zero recursive harness — all useful ideas, built originally

Ansy said take all of it. This batch takes every useful idea from the
Harness2 and Flywheel screenshots and rebuilds it originally inside
Mute/Zero. No external code, dependency, prompt, benchmark, skill, or
data is installed or copied. Model weights stay fixed and honest: this
improves the system around Zero; it does not train Zero.

## What entered

1. **Eight editable components** — system prompt, guardrails, memory,
   skills, tool guidance, subagents, scripts, plugins. Each harness is
   versioned and SHA-256 fingerprinted, with a parent rollback digest.
2. **Task-level recursion** — Propose-Probe-Compose. One invariant probe
   protects safety/evidence/memory rules; one domain probe specialises
   the current task family. Parallel or sequential probes use the same
   gate and budget.
3. **Behavioral contrast without ground truth** — candidate versus
   baseline success, evidence count, noise band, safety violations,
   latency, and cost. Thin evidence extends; worse reverts; only a gain
   beyond noise adopts.
4. **Harnessing-level recursion** — a persistent improvement harness
   stores sourced lessons and version history from adopted/reverted
   experiments, so future tasks start from evidence, not repetition.
5. **Flywheel experiment loop** — goal, one variable, one measure,
   before/after, evidence size, review day, then keep/revert/extend.
6. **Existing Mute architecture** — six senses (ear, eye, tongue,
   touch, context, memory; no nose), specialist sense agents, skills
   as methods, Blood deterministic routing/escalation, Rust guard
   contract, Memless-style sourced memory with sharing/training off,
   fast measurement gate, ECC/OpenFactory review discipline, and the
   five-minute heartbeat reviewing tasks/goals and reporting to itself.

## Safety brakes

- No self-modifying code, prompts, tools, scripts, or plugins without
  version, held-out proof, rollback, and the exact owner gate for
  high-risk components.
- Secrets and external instructions are blocked from edits and lessons.
- Cost budget defaults to zero; latency and safety violations reject.
- Ambiguous, blank, and noise inputs escalate instead of routing.
- Lessons carry source and confidence, can be forgotten by domain, and
  never share or train by default.
- Instant owner stop/takeover remains an invariant.

## What stayed out, and why

- Harness2/Flywheel/Hindsight as dependencies: heavy external runtimes,
  model/API accounts, Postgres/services, and benchmark executors do
  not fit Zero's free, light, on-device target.
- OpenCode/Codex/Claude/Gemini/GLM executors as the product brain:
  external models may be hidden teachers only under Ansy's rules,
  never presented as Zero and never a silent failover.
- Unrestricted network/sandbox-off evaluation: unsafe and contaminates
  evidence.
- Their benchmark gains: publisher-reported on professional tasks with
  external models; not Arabic/dialect, iPhone 11, Windows, RAM, or
  battery proof for Mute.

## Measured here

Local synthetic gate cases plus real-material Arabic/dialect/English
request phrases: probe contrast 48 cases, experiment review 24,
routing 12/12, blank/noise controls 4/4 escalated, 11 unit tests.
See `harness_results.json`. This proves gate logic only. Zero
generation, trained weights, speech, eye engine, Windows, iPhone 11,
RAM, and battery remain unproven and are the next product work.

Finishing slice: merge after gating CI, then wire one measured engine.
