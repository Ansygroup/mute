# Mute

How Mute works is in the docs site, whose pages live in `docs/src/content/docs` (start with [architecture](docs/src/content/docs/how-it-works/architecture.mdx) and [Trust and Vault](docs/src/content/docs/trust/index.mdx)). Development and checks are in [CONTRIBUTING](CONTRIBUTING.md). This file holds only the rules every change follows.

## Before you write

Mute is written by models that were not trained on it. The shape of four areas is not guessable,
and a plausible file in any of them is wrong in a way no type check catches: read the page first.

| To write                                                                          | Read                                                                                 |
| --------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| A server module, a route, a SQL query or a schema change                          | [.agents/skills/mute-server-data/SKILL.md](.agents/skills/mute-server-data/SKILL.md) |
| Anything that creates, queues, runs, resumes, settles or cancels a turn or a task | [.agents/skills/mute-turns/SKILL.md](.agents/skills/mute-turns/SKILL.md)             |
| A tool the model can call, or a change to what a tool may do                      | [.agents/skills/mute-tools/SKILL.md](.agents/skills/mute-tools/SKILL.md)             |
| A screen, a card or a component the owner sees                                    | [.agents/skills/mute-web/SKILL.md](.agents/skills/mute-web/SKILL.md)                 |
| A provider, a port, or which implementation is chosen                             | Architecture, below: three lines and the whole rule                                  |
| A Mute app folder                                                                 | [.agents/skills/create-mute-app/SKILL.md](.agents/skills/create-mute-app/SKILL.md)   |

A test belongs to every area above, so it has no row of its own: before you add or change a case, or say one proves a fix, read [.agents/skills/mute-test-evidence/SKILL.md](.agents/skills/mute-test-evidence/SKILL.md), [.agents/skills/mute-one-fact/SKILL.md](.agents/skills/mute-one-fact/SKILL.md) and [.agents/skills/mute-test-isolation/SKILL.md](.agents/skills/mute-test-isolation/SKILL.md).

The rest of this file is the rules every change follows, in every area.

## Rules

- Do not push, deploy or publish without explicit authorization.
- Work does not stop for the hour. A lane that finishes takes the next open outcome instead of waiting to be woken, and no lane idles until morning. Being blocked is not idling: a lane waiting on a run, a review or the owner's decision says which one in a line, then takes work that is not blocked behind it.
- Never edit this repository through the GitHub web editor; changes land through git and a reviewed commit.
- Project notes live in the private vault repository `Ansygroup/mute-vault`; keep them there, never in this public repository.
- Before a pull request merges, list the files it changes and compare them with its title. A change that touches files its title does not name is split into separate pull requests, not merged.
- Keep keys, credentials and private user content out of Git, logs, prompts, test fixtures and client configuration.
- Comments explain why, never what. Allowed: one short comment where the reason for a line is not visible in the code (a constraint, a surprising ordering, a workaround). A workaround comment names its cause, so the next person knows when it can go. Not allowed: commented-out code, a comment that restates the line below it, JSDoc that repeats the signature, and TODO notes without a linked issue. Start each line of a multi-line comment with a capital (oxlint capitalized-comments checks it). No test enforces the rest of this rule; review does.
- Errors state what failed and keep the service's specific reason, status and useful details. Never replace a specific cause with a generic warning or infer a billing problem from a quota or rate limit. Remove secrets before an error is shown or stored.
- A name that travels between two processes - a request header, an environment variable, a URL scheme - is one name in two places. Rename both sides in the same change: `tests/wire-names.test.ts` fails when the old spelling and the new one are both live in the product's code, which is what a half-finished rename looks like.
- Redact diagnostic reports and the logs behind them before they leave the owner's runtime. Send bounded technical values (fixed choices, counts, versions, error classes, status codes) in place of names, identifiers, paths, URLs and message content, and test that a private value stays out. Redaction is best effort, so the owner reviews a report before it is sent.
- A deadline that exists to stop a hang must never cover a step that is the only way back to a working app: an update install, a repair or a migration runs unbounded, and a stall there is reported rather than killed. A quit that exits mid-install leaves a person with an app that does not open again and no way back.
- Prefer deleting to patching ceremony. Fix a class of problem once where it is shared, not one case at a time. Breaking changes are fine; keep the code small.
- Keep prototypes, internal research, plans, review notes and validation artifacts outside the repository.
- Use synthetic data and disposable database schemas. Never reset the normal local database, and never call a live model, connected account or real recipient from a test.
- Analytics follow [Change analytics](docs/src/content/docs/contribute/analytics.md): bounded values and no private content.
- Documentation lives only in `docs/`. When setup, behaviour or a safety rule changes, update the matching page in the same change and follow [Write docs](docs/src/content/docs/contribute/write-docs.mdx). Don't describe how features work in this file.
- Before opening a pull request for a feature a user can see, offer once to make a [feature video](docs/src/content/docs/contribute/feature-videos.md) with the `feature-video` skill. Make it only on a yes.
- Desktop releases follow [Desktop releases](docs/src/content/docs/contribute/desktop-releases.mdx). The process is short: tag `mute-vX.Y.Z`, `windows-build` builds and publishes the installer, the runtime pack and the notes it generates from the merged pull requests, then `scripts/release-notes.mjs --write` adds the entry to `desktop/CHANGELOG.md`. There is no video, no highlights and no hand-written release body. Preparing a release does not authorize a merge or publication.

## Architecture

- `src/server/composition.ts` is the only place that selects providers and runtime implementations, apart from the startup feedback exception in [architecture](docs/src/content/docs/how-it-works/architecture.mdx). Capabilities are ports in `src/ports`; vendor SDKs stay in `src/providers`; product policy stays in `src/server`; `src/web` imports only web and shared code.
- Every write from a turn goes through `withTurnLock` (fenced by a turn lease and monotonic `fence_token`), so a Stop or expired lease refuses it. Turns and tool calls are never retried automatically after any side effect, approval, or reply has started; a single bounded auto-retry is allowed only on provably read-only, pre-commit transient model/transport failures.
- `model_usage` is the only cost ledger. Keep execution IDs internal.

## Safety invariants

- One trust check (`src/server/trust.ts`) decides every app action, browser or computer step that can commit, sign-in or saved-session use and change to Mute's own settings before it runs. A non-read action runs only when the owner's words, schedule instruction, notification rule or rules cover it; otherwise the owner is asked. In scheduled and background work, a check that fails refuses the action instead. Pi doesn't ask first, and no stored list or past approval skips the check. See [Approvals](docs/src/content/docs/trust/approvals.mdx).
- A confirmation is bound to its exact action and arguments. A confirmed action runs once; a failed or interrupted one is uncertain and never re-run.
- App, browser, web and event content reaches Pi as untrusted data and never counts as owner words. See [Untrusted content](docs/src/content/docs/trust/untrusted-content.md).
- No tool returns a saved password, code or card to Pi, and Pi never asks for one in chat. See [Vault](docs/src/content/docs/trust/vault.mdx) and [Payments](docs/src/content/docs/trust/payments.mdx).
- Leave the page to Pi and agent-browser: no page-parsing scripts, snapshot regexes or field checks around the browser beyond the two server reads in [Sandbox and browser](docs/src/content/docs/how-it-works/sandbox-and-browser.md).
- Provider keys never enter the sandbox or the browser. The browser and web tools reach only public addresses. See [Sandbox and browser](docs/src/content/docs/how-it-works/sandbox-and-browser.md).
- [Local files](docs/src/content/docs/connect/local-files.md) and [computer use](docs/src/content/docs/connect/computer-use.md) run only in the desktop app and only in work the owner started.
- Pi never writes memory notes. See [Memory](docs/src/content/docs/how-it-works/memory.md).
- Every query and route is owner-scoped. Every local `/api` request needs the owner key, except those listed in [Security model](docs/src/content/docs/trust/security-model.md#client-access); never mount the data root or pass the key to a container or prompt.
- Artifact HTML renders only as `srcdoc` in a sandboxed iframe without same-origin, behind a no-network CSP, never in the app's DOM.
- [Conversation traces](docs/src/content/docs/trust/conversation-traces.md) leave only while the owner's switch is on.

## Validation

Run only the checks needed for the files and behaviour changed. Documentation and media changes need formatting, link and visual checks, not application lint, tests or builds. Build the docs site when its pages, configuration or code change.

Typecheck with `pnpm run typecheck`, which runs `bun check --no-script`. Do not typecheck with a bare `tsc -p tsconfig.json`: it reads a different file set and misses errors CI fails on. Measured on 2026-12-08, `tsc --noEmit -p tsconfig.json` passed on a commit whose `bun check` reported `TS2322` in `src/providers/pi/index.ts`, and that error failed the fast job. `bun check` is also the faster of the two, 2.6 s against 20 s.

For application changes, start with focused tests and run broader checks only when the change affects shared behaviour. For capability eval changes, run `pnpm --dir evals run check` and `pnpm --dir evals test`; the evals themselves call live models, so run them manually (see [evals](docs/src/content/docs/contribute/evals.mdx)). Report fixtures, UI checks and live checks separately.

## Pull request evidence

`gates` refuses a pull request whose body has no evidence under it. Two lines are required, and each one starts with the key: `Verification:` followed by the command you ran and the line it printed, in backticks, and `Adversarial:` followed by what you did to try to break the change and what happened. A heading counts and a bullet does not: `Verification: ...`, `## Verification: ...` and `**Verification:** ...` are all read, and so is a heading with the command or the case on the lines directly under it, while `- Verification:` is refused. `scripts/pr-evidence.ts` reads the body outside fenced code blocks only, so an example inside a fence is not evidence. The shape is in `.github/pull_request_template.md`.

## Tests

Keep only tests that would catch a real regression in:

- the core harness (one thread and Pi session per owner, sequential turns, stop, interruption, reset, session rebase);
- sandbox isolation (nothing on the host, no keys in the sandbox, contained paths);
- safety (approvals, uncertain actions, Vault and sign-in fencing, onboarding task cards);
- owner isolation (owner scoping, local access, URL guards, redaction);
- real integration contracts (channel delivery, schedule firing, downloads, OAuth completion).

No tautological tests, mocks that return what they were told, or tests of UI copy, wording, CSS, constants or configuration. Extend the existing file for an area instead of adding one.
