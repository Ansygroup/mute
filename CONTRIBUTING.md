# Contributing to Mute

Thanks for helping improve Mute. The full guide is in the docs: [Contribute to Mute](docs/src/content/docs/contribute/index.mdx). This page has the essentials.

Everyone taking part follows the [code of conduct](CODE_OF_CONDUCT.md).

## Ways to help

- **Create an app connector.** Follow [Creating your own connectors](docs/src/content/docs/contribute/apps/index.md) for MCP, HTTP API, and CLI formats, the AI builder skill, required tests, and approval process. Browse [custom connections](https://nod.n8n.io/docs/connect/community-apps/) for examples.
- **Improve the documentation.** Follow [Write docs](docs/src/content/docs/contribute/write-docs.mdx). You can preview and build the docs site without running Mute.
- **Report a bug** with the [bug report form](https://github.com/Ansygroup/mute/issues/new/choose).
- **Ask a question or share an idea** in [Discussions](https://github.com/Ansygroup/mute/discussions).
- **Report a vulnerability** privately, as described in the [security policy](SECURITY.md). Never in a public issue.
- **Send a pull request.** App-only contributions that use the supported profile follow the app guide. For other work larger than a small fix, open an issue or discussion first.

## Documentation-only changes

For a docs-only change, you do not need to install or run Mute, start Docker, or connect a model. You need Node.js 24.21.0 or newer and pnpm 10.34.5 installed. From the repository root, install the docs dependencies and start the site:

```sh
pnpm --dir docs install --frozen-lockfile
pnpm --dir docs dev
```

Open `http://localhost:4321/docs/` to preview your changes. Before opening a pull request, build the site and check its internal links:

```sh
pnpm --dir docs build
```

See [Write docs](docs/src/content/docs/contribute/write-docs.mdx) for the house style and page guidance.

## Before you push a test

The capability catalog counts tests, it never takes a typed number. Adding a test to a file the
catalog names leaves `docs/capabilities/catalog.json` stale, and the `check` job fails on it. Before
you push, run `node scripts/capability-check.mjs --write` and commit what it writes:

```sh
node scripts/capability-check.mjs --write && pnpm format
```

Run the checks the CI runs before you push, so the CI is not where a type error or a lint error is
found. The typecheck needs about 6 GB of memory; `bun check --no-script` is what the `fast` job runs:

```sh
bun check --no-script
npx oxlint && node scripts/check-architecture.mjs && node scripts/check-capabilities.mjs
npx tsx --test tests/<the tests you touched>.test.ts
```

## Set up and check

For application changes, follow [Install from source](docs/src/content/docs/get-started/install-from-source.mdx), then run Mute with automatic reload:

```sh
pnpm run dev
```

Use your own model key and accounts. Run checks that match the files and behavior you change. Documentation and media changes need formatting, link, and visual checks, without application tests or builds. Build the docs site when its pages, configuration, or code change.

For application changes, start with focused tests. Run broader checks only when needed to verify the affected behavior. See [Checks and tests](docs/src/content/docs/contribute/checks-and-tests.md).

## Check a patch in a sandbox

A task sandbox has no Docker daemon, and its `/workspace` is a network volume rather than a disk. Installing the tree there runs long enough to be killed partway through, which leaves a `node_modules` whose links point at a path from an earlier container. On local disk the same install takes about twenty seconds. Two scripts use that:

```sh
# a working copy in ~/mute with the Node, pnpm and PostgreSQL versions CI uses
scripts/sandbox-setup.sh --from /workspace/my-tree --dir ~/mute

# the checks CI runs, plus the test files you touched
cd ~/mute && scripts/sandbox-check.sh --db tests/the-test-you-touched.test.ts
```

Leave out `--from` to clone `main` instead. Pass `--db` for a test file that reads `TEST_DATABASE_URL`: it starts a disposable PostgreSQL that lives for that one command, because the sandbox stops background processes when a command returns. `--suite --shard 1/3` runs the suite a command at a time and resumes where it stopped, so the whole suite is fifteen to twenty calls instead of impossible. See [Check a patch in a sandbox](docs/src/content/docs/contribute/checks-and-tests.md#check-a-patch-in-a-sandbox) for what it covers and what it does not.

## Pull requests

- Use a [Conventional Commits](https://www.conventionalcommits.org/en/v1.0.0/) title, such as `fix(backend): handle a missing session`.
- Keep each pull request to one change, fill in the template, and explain why and how you tested it.
- For a feature a user can see, add a short [feature video](docs/src/content/docs/contribute/feature-videos.md).
- Call out changes to approvals, the trust check, Vault, sign-in, the sandbox or owner isolation.
- Keep keys, credentials and private content out of code, tests, logs and screenshots.
- Update the docs in [`docs/`](docs/README.md) when setup or behaviour changes.
- A new test changes a capability's count. Run `pnpm run check:capabilities`, which regenerates `docs/capabilities/catalog.json`, and commit the regenerated file with the test.

A maintainer reviews every change. See [Pull requests](docs/src/content/docs/contribute/pull-requests.md) for review, merge and release details.

## License

Mute is licensed under the [Apache License 2.0](LICENSES/Apache-2.0.txt). Contributions you submit are licensed under the same terms, as section 5 of the license describes.
