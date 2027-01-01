# Zero engineering skill — internal agent wiring (2026-12-29)

Ansy: "عادي تكون داخل ويكون وكيل هو اللي يستخدمها من الداخل" — the
skill lives inside; an internal agent uses it, not the user. Original
in-house code; no public skill/code copied or installed.

## Where it sits
Internal agent task card -> batch gate -> implement -> evidence ->
review -> ready_for_card. The user never sees the skill; they see
results, evidence, and one approval card. ready_for_card never means
pushed: push/merge/publish still need Ansy's exact card/word.

## Task card (required, fail-closed)
agent, project, behaviour, test_name, assertion, denominator,
evidence_label (synthetic|real|mixed; real needs named source),
limits, rollback, glossary, files, allowed_prefixes, red_first.
Missing any field = blocked with named issues. Implementation before
red, undefined CamelCase/acronym terms, out-of-scope/forbidden/escape
paths, >12 files: all blocked. Secrets/accounts/money/publishing
paths never pass, no agent override.

## Stage rules
intake -> gate -> implement -> evidence -> review -> ready_for_card.
One step at a time; gate re-checked before implement; review needs
evidence attached; ready_for_card needs a named reviewer (Instinct
critique lane). Stage skips blocked.

## Built
zero_batch_gate.py (stdlib only, no network/secrets): check_card(),
advance(), bench(). Wraps the zero_engineering checks (TDD, glossary,
scope) plus denominator/evidence-label/rollback discipline from our
own batch failures (VAD 83/83 tautology, unlabelled synthetic).

## Measured (synthetic, author-made, this VM)
22/22 cases: good card passes; each of 9 required fields missing
blocked; no-red, impl-before-red, unlabelled evidence, real-without-
source, undefined term, secret path, out-of-scope, too-many-files
blocked; full walk reaches ready_for_card; stage skip, review
without evidence, ready without reviewer blocked.
0.0068 ms per gate (1000 runs) — negligible vs decision latency.

## Limits, honest
- Prototype, not yet enforced in hub writes, Mute chat, or PR flow.
  Next: run check_card on every batch summary before a push card is
  requested; log gate verdicts with the batch.
- Checks card shape, not test quality; a red test can assert wrong.
- Glossary regex: CamelCase/acronyms only; Arabic/lowercase jargon
  passes. Scope is prefix-based; symlinks/renames not covered.
- Author-made cases; needs independently authored held-out cards,
  incl. Arabic behaviour text and bypass attempts.
