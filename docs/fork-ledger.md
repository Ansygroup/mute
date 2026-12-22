# The fork ledger

How many files in this tree came from n8n's Nod, counted by a command instead of a document.

    node scripts/fork-ledger.mjs
    node scripts/fork-ledger.mjs --json
    node scripts/fork-ledger.mjs --ref <commit> --fork-point upstream-fork-point

The comparison point is the tag `upstream-fork-point`, which marks the last upstream commit before this
repository's own history begins (`UPSTREAM.md`). Both sides are read from this clone, so two people on the
same commit get the same answer, and a clone without the tag fails with exit code 2 instead of counting
zero.

## What it counts, and what it does not

It counts **files**, by path: a file that exists at the fork point and at the commit being counted is Nod's,
unless its content changed; a file that exists only in the newer commit is ours; a file that exists only at
the fork point is a deletion. It does not count lines, it does not judge authorship, and it does not know
which of our files were written by adapting a Nod file by hand.

## The two bases

The command prints both, and they are not interchangeable.

| Basis      | What it is                                                                       | At `8f62f59`, 2026-12-22                          |
| ---------- | -------------------------------------------------------------------------------- | ------------------------------------------------- |
| Whole tree | Every path that came from the fork point                                         | 1,565 Nod files: 1,062 byte-identical, 503 edited |
| Code paths | The same, minus `docs/`, `evals/`, `public/`, `.claude/`, `.agents/`, `patches/` | 819 Nod files                                     |
| Tail       | The difference between the two                                                   | 746 files                                         |

Any figure about Nod has to say which basis it used. A figure that does not is not a figure.

## The plan's 1,220

The rebuild plan quotes 1,220 Nod files, with 366 edited and 854 byte-identical, taken by the dissection on
2026-12-22 against the fork commit `4178ac0f`. That figure does not reproduce from the tree by any rule
tried here:

| Rule                                                             | Nod files |
| ---------------------------------------------------------------- | --------- |
| Present at the fork point and at `8f62f59` (whole tree)          | 1,565     |
| The same, minus the not-code directories listed above            | 819       |
| Present in the newer upstream tag `nod-v0.10.9` and at `8f62f59` | 1,605     |

The three answers differ by hundreds of files, so the 1,220 is recorded here as a figure whose rule was
not written down rather than as a number this command confirms. Every figure the plan uses should be
re-derived from this command before the phase that spends it is scoped, and the plan's table updated if the
basis it was built on turns out to be a third rule.

## Where it runs

Nothing yet: this patch adds the command and its test. The CI check that fails when the count rises is the
next commit, and it will compare against a stored row rather than against a sentence.
