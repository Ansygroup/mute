# Matt Pocock skills idea — verdict for Zero (2026-12-29)

Source: Ansy's screenshot only (repo file list, "AI Skills for Real
Engineers", MIT licence shown, commit line "implement: call tdd before
changing behaviour"). Repo contents were NOT fetched or copied.
In-house rule stands: no public skills/code installed; ideas only,
original implementation.

## Benefit to Ansy / Zero / Mute
- TDD-before-behaviour is exactly our weak spot: batches shipped on
  synthetic numbers that could not fail (VAD 83/83 tautology). A gate
  that demands a failing test first, a named assertion, and no
  implementation before red makes "measured" mean something.
- Glossary/scope files (GLOSSARY.md, SCOPE.md in screenshot) match our
  denominator discipline: undefined terms and out-of-scope files are
  where agents drift, rename things, and touch forbidden paths.
- AGENTS.md as single instruction entry matches our hub STATE-NEXT
  pattern; one named current version, less version confusion.

## What we built (original, in-house)
`zero_engineering.py` — stdlib-only gate, no network/secrets:
- check_tdd: behaviour + test name + red-first + assertion required;
  implementation before red blocked.
- check_glossary: capitalised/domain terms used but undefined flagged.
- check_scope: allowed prefixes, max 12 files, secret/forbidden paths
  and `..` escapes blocked.

## Measured (synthetic, author-made, this VM)
- 12/12 cases: good plan passes; no-red, impl-before-red, no-assertion,
  empty behaviour, undefined term, out-of-scope, secret path, path
  escape, too-many-files all blocked.
- 0.0059 ms per gate (1000 runs). Negligible next to decision latency.

## Limits, honest
- Author-made cases; gate checks plan shape, not test quality. A red
  test can still assert the wrong thing.
- Glossary regex catches CamelCase/acronyms only; Arabic terms and
  lowercase jargon pass unflagged.
- Scope check is prefix-based; symlinks/renames not covered.
- Not wired into Mute chat, hub writes, or PR flow yet. Next: run gate
  on every batch summary before push card; independently authored
  held-out cases; Arabic glossary terms.
- Screenshot star/fork counts are the post's claim, not verified, and
  popularity is not evidence it fits Zero.
