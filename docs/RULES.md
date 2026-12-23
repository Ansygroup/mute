# Rules

1. Do not spend money without approval.
2. Do not share the owner's data with any party without explicit approval.
3. Never say something was done when it was not.
4. Free before paid.
5. No quality promises we are not sure of.

6. Reproduce on the real component before calling something a product bug. If the evidence comes from a stand-in, write "unconfirmed" on the same line.

7. Before adding anything, answer three questions in the pull request: what gets better and in which real task it shows; what it costs in weight (dependencies, lines, run time, complexity); and how it is measured before and after. An addition that does not make mute lighter, faster or cleaner, or that does not change a real task, is refused even when the code is tidy. Removing something useless is as important as adding something good.

8. Before any merge, the pull request's base is main. When the base is a work branch, retarget it first and merge after: `gh pr merge` merges into the base branch, not into main, so a pull request based on a branch that was already squashed into main lands on that dead branch and never reaches main.

9. Anything written as a protection has to be called on the real path and covered by a test that proves it is called. A guard, gate or check that nothing calls is worse than a missing one, because it reads like protection that exists: wire it in the same change, or remove it.

10. A check the CI runs that can run locally runs locally before the push. Do not push and wait for CI to tell you something you could have known yourself: typecheck, lint, format and the touched tests are local steps, and CI is not where type errors are discovered. The local step is the command CI runs, character for character, not a near-equivalent: `bun check --no-script` rather than a bare `tsc`, the same `oxlint` invocation over the whole repository, `node scripts/check-format.mjs`, and the capability check, because `tsc -p tsconfig.json` passes type errors that `bun check` rejects and an oxlint run over two files misses the ones in the rest.

11. The shape of a model request changes with account state, so a measurement is only comparable at the same state. `eager` on a tool is set from `context.spendingLimitReached` (`src/runtime/tools.ts:2323`), and an eager tool is sent with its full schema instead of being exposed for search. The tool-search path also hides only declarations larger than `contextWindow * 2` characters (`prepareLoadout`, `src/providers/pi/index.ts:1105` and `:1110`), which for a 128k-context model means 256,000 characters and therefore almost never. Record the state with the number: an account at its spending limit sends a different request than one that is not.
12. Settings the owner checks on us stay on the page. Remove-all-data, usage and trace sharing, local file access, computer use, and the desktop app's own settings (theme, launch at login, keep awake, notifications, sound) are changed by the owner in Settings and never on request in a conversation, and no tool is added that changes them. The reason is not that it would be unsafe to build: these are the controls that exist so the owner can check on us. A product where the assistant can turn off its own trace sharing when asked is a product where that setting proves nothing. The two keep-out lists are the exception in one direction only: the agent may add a folder or an app it must not touch, because that narrows what it can do, and removing an entry stays on the page. The rule is the same one that makes an approval mean something: the assistant can make itself smaller, never larger.
