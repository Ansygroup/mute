# Rules

1. Do not spend money without approval.
2. Do not share the owner's data with any party without explicit approval.
3. Never say something was done when it was not.
4. Free before paid.
5. No quality promises we are not sure of.

6. Reproduce on the real component before calling something a product bug. If the evidence comes from a stand-in, write "unconfirmed" on the same line.

7. Before adding anything, answer three questions in the pull request: what gets better and in which real task it shows; what it costs in weight (dependencies, lines, run time, complexity); and how it is measured before and after. An addition that does not make mute lighter, faster or cleaner, or that does not change a real task, is refused even when the code is tidy. Removing something useless is as important as adding something good.

8. Before any merge, the pull request's base is main. When the base is a work branch, retarget it first and merge after: `gh pr merge` merges into the base branch, not into main, so a pull request based on a branch that was already squashed into main lands on that dead branch and never reaches main.

11. The shape of a model request changes with account state, so a measurement is only comparable at the same state. `eager` on a tool is set from `context.spendingLimitReached` (`src/runtime/tools.ts:1963`), and an eager tool is sent with its full schema instead of being exposed for search (`src/providers/pi/index.ts:819`). The tool-search path also hides only declarations larger than `contextWindow * 2` characters (`prepareLoadout`, `src/providers/pi/index.ts:897`), which for a 128k-context model means 256,000 characters and therefore almost never. Record the state with the number: an account at its spending limit sends a different request than one that is not.
