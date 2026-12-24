# The trust gate, in Rattle

Mute's rule, written in the Rattle language as its guide teaches it: a step that can
commit something the owner did not ask for may run only when the owner's own words,
on a trusted channel, cover that step.

| Part                        | What it is                                                                                                                   |
| --------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| `permits(commits, covered)` | The decision, with a contract the prover checks: if it returns true, the step does not commit or the owner's words cover it. |
| `Cleared`                   | The token: private fields, and a ghost invariant saying the step was allowed, so `check` is the only way to build one.       |
| `commit(_cleared, value)`   | The committing step, whose only ticket is a `Cleared`.                                                                       |

`check` calls `permits` and builds the token, so the decision's contract has to carry into
the token's invariant: weaken `permits` and the crate stops building.

What this does not prove is that `commit` is the only way to take a committing step in Mute
itself. A proof assistant sees this crate, not Mute's call graph. Here that claim rests on
the token being the only accepted argument and the fields being private.

**Never compiled.** It was written on a machine that could not build Rattle, so the syntax
is unverified until `rattle-trust-gate` runs green and prints the prover's verdict.
