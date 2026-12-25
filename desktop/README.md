# Mute desktop

The Electron app packages Mute for Mac, Windows and Linux (Flatpak preview). It starts the server, web app, workspace and browser inside a private virtual machine.

- [Install the desktop app](../docs/src/content/docs/get-started/install-desktop.mdx)
- [Where your data lives](../docs/src/content/docs/get-started/install-desktop.mdx): what runs locally, data locations and updates
- [Desktop releases](../docs/src/content/docs/contribute/desktop-releases.mdx): how a version is built, signed and published

```sh
pnpm install --frozen-lockfile
pnpm --dir desktop install --frozen-lockfile
pnpm run desktop:prepare
pnpm run build
pnpm run desktop:test
pnpm run desktop:dev       # unpackaged development run
pnpm run desktop:build     # app, DMG and runtime pack in dist/desktop
```

Set `MUTE_DESKTOP_USER_DATA` to a new directory for a fresh development profile.

## Why a source change can do nothing

`desktop/main/engine.mjs` imports `src/server/index.bundle.mjs` when that file exists, unless `MUTE_ENGINE_SOURCE=1` is set. `desktop:build` writes that file and `.gitignore` hides it, so a checkout that has been packaged once keeps it, and any run that does not set the variable serves the last build instead of your edit. A change under `src/server` then appears to do nothing, and nothing fails.

`desktop:dev` sets the variable, so a development run reads `src/server/index.ts` through `tsx` and your edit is the code that runs. For any other run, rebuild the bundle or delete it:

```sh
node desktop/scripts/build-engine.mjs   # rebuild from the current source
rm src/server/index.bundle.mjs          # run from src/server/index.ts through tsx
```

`pnpm run dev` is not affected: `scripts/start.mjs` runs `tsx` on `src/server/index.ts` and never looks at the bundle. `desktop/test/engine-entry.test.mjs` pins the order, because a fallback that ran first would put the 2,683 ms transform back without failing anything.
