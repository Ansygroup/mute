# Mute

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/mute-lockup-dark.svg">
  <img src="docs/assets/mute-lockup.svg" alt="Mute" width="220">
</picture>

Mute is a personal agent that runs on your own machine and works through a real browser and a
workspace of its own. It takes a task in plain language, plans it, and asks for your approval
before it sends, books, buys or changes anything on your behalf.

Mute started from [Nod](https://github.com/n8n-io/nod) and it is a research preview.

## Current state

This section is the honest one. It describes what this repository does today, not what it is
meant to do.

**Works today.** A conversation runs against a model you choose and streams an answer. The agent
has tools (read, write, edit, bash, web search, a workspace, a browser) and it uses them inside a
turn. Memory, scheduled wakes, approvals, capabilities (PDF, Word, audio, video, image editing,
browser work) and the desktop build all exist in the tree and are exercised by the test suite.
The whole suite runs in CI on every pull request, split across three shards, with a Postgres
service, plus separate jobs for capabilities, the desktop acceptance path and a first-run smoke
test.

**Not proven: the free tier answering a turn end to end.** Mute can run with no API key at all,
through the anonymous tier of `text.pollinations.ai`. That is the path a stranger lands on first,
and it is the one still being proven: the soak run that measures it has not yet recorded an
answered turn. Two causes were found, an empty `tools` array that the provider refuses with a
misleading "Invalid model or alias" error, and a long cooldown that one such refusal put on the
only keyless provider, and both fixes are on main. Until a soak leg reports answered turns, treat
the free tier as unproven.

**Known limits.** The anonymous free tier answers one request every 45 seconds per network and
about 100 replies a day per IP, so it cannot be a fast route and it is not meant to be. A model
key, or a ChatGPT sign-in, is the path for real use.

## The desktop

The app is one desktop, not a chat page with a panel bolted on. The conversation is a window on the
left and the work opens in windows beside it, and both kinds of window carry the same bar: a state
dot, the name, the age and a state pill. A window is as big as the work in it, and a window that has
finished says so rather than ending in empty space.

Colour means one thing everywhere: green is running or affirmative, amber needs you, grey is idle,
and violet marks a screen that is not a task.

The first run is the same window frame as the desktop. It asks for the model, the first thing to
take off your plate, and whether Mute may notify you, and it asks about sharing usage only when
usage sharing is on or traces are offered.

The design lives in `src/web/design/`: `room.css` for the desk and the window frame, `mute-chat.css`
for the conversation window, `workspace-desktop.css` for task windows, `settings-panel.css` for
settings, `vault-page.css` for the Vault, and `onboarding.css` for the first run.

## Run it locally

Requirements: Node 24.21 or newer (`engines` in `package.json`), pnpm 10.34.5 (`packageManager`),
Docker, and about 8 GB of memory. The defaults in `compose.yaml` are sized for 8 GB or less.

```sh
git clone https://github.com/Ansygroup/mute.git
cd mute
pnpm install
pnpm start
```

`pnpm start` brings up Postgres and the browser container with `compose.yaml`, applies the
database schema, builds the web UI and starts the server. It reads the Docker daemon's memory to
set container ceilings; `MUTE_BROWSER_MEMORY` and `MUTE_WORKSPACE_MEMORY` override them.

For development, `pnpm dev` runs the same startup without the production build, and
`pnpm dev:server` runs only the server with a file watcher.

No key is required to start. If you have one, Mute uses it; the free tier is the fallback.

### Configuration

The variables that matter, all optional:

| Variable                                       | What it does                                                                                     |
| ---------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| `DATABASE_URL`                                 | Postgres connection string. Set by `pnpm start`; set it yourself if you bring your own database. |
| `MUTE_DATA_ROOT`                               | Where local state lives. Default `.local`. Must be absolute if you set it.                       |
| `PORT`                                         | Port the server listens on.                                                                      |
| `MUTE_AUTH_TOKEN`                              | Bearer token the HTTP API requires when it is set.                                               |
| `MUTE_BROWSER_MEMORY`, `MUTE_WORKSPACE_MEMORY` | Container ceilings in Docker.                                                                    |

Every setting is named `MUTE_*`. A `.env` that still uses the old `NOD_*` names keeps working: `src/server/env-namespace.mjs` publishes each old name under its new one before anything reads it, and prints one warning naming both. Compose reads the file itself, so an older `.env` needs its keys renamed once with `sed -i 's/^NOD_/MUTE_/' .env`.

The full env contract is `src/server/config.ts`; the two names are mapped in `src/server/env-namespace.mjs`.

## Tests and checks

```sh
pnpm test          # the test suite
pnpm check         # typecheck, lint, architecture and capability checks, formatting
```

`pnpm check` is what CI runs. Two of the three shards need a database: set `TEST_DATABASE_URL` and
they run, otherwise those tests skip.

## Where the code lives

Read `docs/code-map.md` first: it maps each part of the system to the file that owns it, and
`docs/code-map-index.md` is the per-file index with the question each file answers. The map is
maintained with the code, so it is more reliable than any summary here.

The short version: `src/server/` is the HTTP server, the runtime loop and the free-tier gateway;
`src/runtime/` holds the skills and the tool surface; `src/providers/` adapts model providers;
`desktop/` builds the desktop app; `tests/` is the suite.

## Licence and contributions

Apache 2.0, in `LICENSES/Apache-2.0.txt`. Mute is a modified version of Nod (Apache 2.0, Copyright n8n GmbH).
Third-party attributions, including the upstream notice and the notices for the libraries and skills this tree depends on, are in [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md).
Issues and pull requests are welcome. A change is ready when
`pnpm check` passes and CI is green; pull requests that change behaviour need a test that fails
before the change.
