## Summary

<!-- What changes and why. Add screenshots or a short video for UI changes. For a feature a user can see, add a feature video: https://nod.n8n.io/docs/contribute/feature-videos/ -->

## How to test

<!-- Steps a reviewer can follow, with synthetic data. Say which checks you ran. -->

Two lines in this section are required, and `gates` refuses the pull request without them:

- `Verification:` what you ran and what it printed. The command and the line it printed, in backticks — not "the tests pass".
- `Adversarial:` what would have to be true for this change to be wrong, and what you did to try to break it. If you tried and found nothing, say that and say what you tried.

The same gate compares a `receipt` block with the tree it is about to merge, so paste one in as well:

- `receipt` a code block naming the commit the evidence was produced on, the platform, where the numbers came from, and the sha256 of every file they rest on. `node --experimental-transform-types scripts/pr-evidence.ts write --files <the files> --tests <the tests>` prints it from the tree you measured on. A receipt from another tree is refused by name, not warned about.

## Related issues

<!-- Link the GitHub issue or Linear ticket. Use "Fixes #123" to close an issue on merge. -->

## Checklist

- [ ] The PR title uses `type: description` or `type(scope): description`, such as `fix(backend): handle a missing session`. The scope is optional. Add `!` before the colon for a breaking change.
- [ ] I reviewed this change and take responsibility for it.
- [ ] I ran checks that match the changed files and behavior, and listed the results above. Documentation and media changes do not need application tests or builds.
- [ ] New tests would catch a real regression ([test policy](https://github.com/Ansygroup/mute/blob/main/AGENTS.md#tests)), or none are needed.
- [ ] No keys, credentials, real accounts, private conversations or other people's data in code, tests, fixtures, logs or screenshots.
- [ ] Docs are updated where setup or behaviour changed.
- [ ] For an app connector, I ran `pnpm check:apps`, included separate provider acceptance results, and completed the [app approval requirements](https://nod.n8n.io/docs/contribute/apps/approval/).
- [ ] Changes to approvals, the trust check, Vault, sign-in, the sandbox or owner isolation are called out in the summary.
