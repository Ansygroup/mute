---
name: mute-one-fact
description: Keep one owner for each fact. Use when a value is computed in a second place, a name is compared in one form and used in another, or a stored string is built from what a card shows.
---

# One fact, one owner

A fact computed in two places will disagree with itself. One module owns each fact, and everything
that needs it calls that module. A second copy is a bug even when it currently agrees: the day one
copy changes is the day nothing tells you.

## Two that disagreed

**A name compared in one form, used in another.** Every money check compared the whole action
string, and the product prefix on action names was being renamed, so both spellings were live at
once. An action under the new spelling was not in a list of old-spelling names, and the gate
answered "not money": the hole was latent only while every money action still carried the old
prefix. The fix moved the comparison into `src/shared/action-spelling.ts`, so the list, the browser
card check and the privacy prefix test all ask one question (`d38a4cfb3`, `e417d1588`).

**A stored string built from what a card displays.** `actionTarget` built the stored target from the
card's display fields, and called the card's builder without the recorded details, which is how an
account line reached a target as "Unknown". Any field added to a card would have changed every
stored target and every earlier-actions ledger entry behind it. The target now maps from the action
and its arguments; the display fields stay for the card. Changing what a ledger records needs
evidence, and that change carried it: its commit message reports 1,250 captured cases with 0
differences (`8e30f92bf`). That number is the commit's claim about a run and has not been re-run
from this tree - if you need it as evidence rather than as a citation, run it.

## Where this tree already does it

`src/server/composition.ts` is the only place that selects providers. `model_usage` is the only cost
ledger. `perf-budgets.json` holds the ceilings, and the perf skill reads them there because an
example drifts. `tests/wire-names.test.ts` fails when one name is live under two spellings across a
process boundary.

## How to check you followed it

- Ask what changes when the fact changes. If more than one place must change, the fact has no owner
  yet: move it into the module that owns it and import it from there.
- The case that holds it changes the fact at the owner and asserts the other reader follows, as
  `tests/money-gate-spellings.test.ts` runs every money action under both spellings.
- A copy you cannot remove is declared, not hidden: a shared constant in a shared module, or a wire
  name with a test that refuses the two spellings.

## When the rule cannot be followed

A stored value and a displayed value are two facts, not one copy. Name them apart (`target` and
`fields`) so a later change cannot join them again. When a copy has to cross a process boundary, the
test is the owner; say so in the commit.

Adapted from obra/superpowers (Jesse Vincent), MIT: verification-before-completion and
test-driven-development.
