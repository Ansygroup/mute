# Superpowers + Elephant/Goldfish idea (2026-12-29)

Ansy named them 13:21 Cairo. Verdict: take the pattern, never install
or copy public skills. Hidden internal agent use does not make external
instructions safe; source, permissions and drift are the risk.

## What each idea is (public summaries, not copied)
- Elephant/Goldfish: a remembering main agent writes the design; fresh
  reviewers with no conversation memory read only the design and named
  code. If they misread it, the design is unclear. Human decides.
- Superpowers: build discipline — small tasks, tests first, systematic
  debugging, verification before claiming done, review before finish.
- Overlap risk: both want brainstorm/plan. One owner per phase or they
  fight and burn context.

## Benefit to Zero/Mute
Our failures were context failures: circular synthetic numbers, vague
acceptance, unlabelled evidence, scope drift. Fresh-context review
catches what the author fills in from memory. Persistent pack keeps
decisions without carrying raw chat. Build gate keeps red-first and
verify-before-done. This serves context, lightness and speed directly:
smaller packets, fewer wrong builds.

## Original in-house skill built
zero_context_review.py (stdlib, no network/secrets):
- elephant_pack(): decisions/constraints only, no raw chat/secrets.
- goldfish_packet(): allowlist fields only; chat/private/account stripped.
- review_design(): required goal/users/scope/non-goals/acceptance/
  denominator/evidence-label/limits/rollback/glossary; forbidden
  secret/account/money/publish words; undefined terms; vague acceptance;
  real-without-source; unresolved open questions.
- build_gate(): reviewed design + small tasks, red-first, verify step.

## Measured (synthetic, author-made, this VM)
22/22 cases pass; 0.0398 ms per gate (1000 runs). Good design passes;
each missing required field, secret wording, undefined term, vague
acceptance, real-without-source, open question, no/not-red/too-big/
unverified task blocked; goldfish packet leaks no private fields;
elephant pack carries no raw chat.

## Limits, honest
Checks design shape, not truth or taste. A clear design can still be
wrong; fresh reviewer quality depends on the reviewer. Glossary regex
CamelCase/acronyms only, Arabic jargon passes. Forbidden-word list is
English and shallow. Cases author-made; needs independently authored
held-out designs, incl. Arabic and bypass attempts. Not yet enforced
in hub writes or PR flow. Next: run review_design on every batch
summary before a push card; Instinct as named fresh reviewer.
