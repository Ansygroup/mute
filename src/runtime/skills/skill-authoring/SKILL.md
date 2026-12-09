---
name: skill-authoring
description: 'Decide when a procedure deserves a saved skill, then write one the next run can follow cold: named for its trigger, step by step, ending in a step that verifies the result. Use when the same job comes round a second time.'
license: MIT
metadata:
  title: 'Skill Authoring'
  category: 'Engineering'
  author: 'StarNet, adapted'
  version: '1.0.0'
---

A skill is how: the steps for a job that comes round again. A fact belongs in memory and a recurring job belongs in a schedule; a skill holds the order of steps, the traps, and the check that proves it worked.

## When a procedure earns a skill

- You did it, it worked, and the same job will come round again.
- It took discovery: a non-obvious order, a trap you hit, a check that caught a real mistake.
- The owner corrected how you did it, and the correction holds for the next run too.

Not a skill: a one-off, a fact, or anything you have not seen work end to end.

## Method

1. **Look in the library first.** `skills` with no arguments lists what is installed; reading one loads its steps. If an installed skill already covers most of the job, improve that one instead of adding a near-duplicate that splits future runs between two half-right versions.
2. **Name it for the trigger.** The name is the job, not the tool: `invoice-reconcile`, not `pdf-parse`. The description is one line saying what it does and when to use it, because that line is what decides whether a later run loads it at all.
3. **Write the body for a reader with no context.** The next run has not seen this conversation. Number the steps; in each one name the tool it calls and the path or argument it needs, and say what a good result looks like. Put each trap inside the step where it bites, not in a footnote at the end.
4. **Make verification a step.** The last step proves the result: the check that was run and the output that meant success. Without it the next run can stop at "looks done".
5. **Write the don'ts.** The mistakes you made or nearly made, stated plainly, with why.
6. **Declare the tools it calls.** A skill lives at `src/runtime/skills/<name>/SKILL.md`, and its frontmatter `tools:` must name every app or external tool the body calls. A call to a tool that is neither installed nor declared is refused by the body scan, and that refusal is the point.
7. **Generalize without going vague.** Replace today's specifics with what varies and keep the facts that do not change. Never put a key, token or password in a skill; name where the value comes from instead.
8. **Read it back as a stranger.** Follow every step in your head; wherever you had to fill something in from memory, write that into the step.

## Keep the library lean

- One procedure per skill. A skill that does three things gets loaded for all three and followed wrongly for two.
- When two skills overlap, merge into the better one and remove the other.
- A skill nobody loads for a month is probably stale: fix it or remove it.

## Rules

- Never save a procedure you have not seen work.
- Never rewrite a skill you have not just read.
- A skill that changes a shared file runs the repo's checks on that file before it is offered: the skill tests, the body scan, the type check.

## Done means

The skill is listed, a run with no context could follow every step, the last step verifies the result, and no near-duplicate stays beside it.
