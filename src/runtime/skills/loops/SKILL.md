---
name: loops
description: Eleven named review loops (Overseer, Truth Auditor, Green Guardian, Janitor, Adversarial Reviewer, Debt Burner, Security Sweep, Perfectionist, Dogfood, Red-to-Green Closer, Beginner Run). Use when work needs a second pass with a named standard, or when a result must be proved rather than claimed.
---

# Loops

Each loop in `references/` is one review pass with a fixed standard and a fixed output. Read the
one the work needs, follow its steps, and report in its shape. Do not run several at once and
blend their findings.

Rank what you find in this order, always:

1. **Corrupts state** - it wrote something wrong, or destroyed something that existed.
2. **Lies** - it claims a result the evidence does not support.
3. **Hangs** - it waits forever or gives up without saying so.
4. **Ugly error** - it fails honestly but unreadably.

A finding in a higher class is never traded for several in a lower one.

## No loop ever fake-greens

A loop reports green only from an artifact it read: a test run with its output, a file with its
path, a request with its status. "Should work", "no errors seen" and "nothing still running" are
not green. If a check cannot be run, say it was not run and say why; that is a better answer than
a pass nobody earned.
