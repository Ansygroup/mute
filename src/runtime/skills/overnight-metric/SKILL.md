---
name: overnight-metric
description: Run a loop that improves one number while the owner sleeps, with one change per commit on its own branch, kept only when the command's number improves, every try logged to results.tsv, inside a fixed time and token budget. Use when one command prints one number and you know which way is better.
---

# Overnight metric loop

Adapted from Andrej Karpathy's [autoresearch](https://github.com/karpathy/autoresearch) `program.md` (MIT, per its README). His version tunes a training script; this one works for any project where one command prints one number. The port is the one in [astra-overnight](https://github.com/51bodila/101-percent-of-astra-6.3) (MIT).

Karpathy: "a user might leave you running while they sleep. If each experiment takes you ~5 minutes then you can run approx 12/hour, for a total of about 100 over the duration of the average human sleep."

## Does it fit

Yes when one command prints one number and you know which direction is better: test time, bundle size, a benchmark score, an eval pass rate, page load, memory. One try takes minutes, not hours.

No when "better" needs a person to judge, like a design or a paragraph, or when a try would reach a real database, production, money or someone else's data.

## Agree before the loop starts

The metric: the exact command, the line it prints and the direction. The files you may change; everything else is read-only. The metric script, the tests it scores and their data are the judge and stay read-only, because a number you can edit gets better while the code does not. A time per try and a hard kill limit. A time budget for the night and a token budget. No new packages and no network calls the project does not already make.

Then run the baseline unchanged and log it as `keep`, because every later number is compared with it.

## The loop

Repeat until the budget ends. One idea, one change, one commit on the branch, with a one-line message. Run the metric command with its output going to `run.log` and read the number from there, not from the flooded context. Append one row to `results.tsv`, tab-separated and untracked, with the commit, the number, the seconds and `keep`, `discard` or `crash`, plus what you tried.

Better number: keep the commit and build on it. Equal or worse: check the branch, HEAD and that nothing unrelated moved, then `git reset --keep` back to the last kept commit.

A crash is a discard with its reason written down. A typo or a missing import is worth one more run; an idea that is broken is a `crash` row and the next idea. Over the kill limit, stop the run, log `crash`, reset.

An equal number with less code wins: removing something and holding the number is the best result there is.

## Do not stop to ask

Karpathy: "do NOT pause to ask the human if you should continue." The owner may be asleep. Out of ideas: re-read the files in scope, combine two near misses, try a bolder change.

Stop only when the budget ends, when the baseline itself fails so nothing can be compared, or when every idea left needs something outside the agreed scope. Log that and move on instead of working around it.

## In the morning

Report the baseline and the best number with the commit that produced it, how many tries were kept, discarded and crashed, the changes that helped most with their numbers, and `git diff --stat` from the start commit. Then run the full test suite on the best commit, because the loop checked one number and nothing else. The owner reviews and merges.
