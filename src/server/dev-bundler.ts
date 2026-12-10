// The Vite dev server watches the project tree: one fs.watch per file and directory.
// A runner checkout of this repository reaches 2,664 of them, and the probe caught the
// Caller: `createFsWatchInstance` under `NodeFsHandler._handleDir` on the repo root
// (measure run 48066002482, artifact 16176106562).
// Those handles sit inside the server process and read as a leak in any profile, so the
// Bundler starts only for a developer: development mode, not the desktop app.
// A bare `tsx src/server/index.ts` is a server, and it serves the built SPA from dist/web.
export function devBundlerEnabled(input: {
  developmentMode: boolean;
  desktopMode: boolean;
}): boolean {
  return input.developmentMode && !input.desktopMode;
}

// Vite watches every directory it can see.
// A checkout of this repository held 2,652 fs.watch handles, counted with
// .github/measure/handle-probe.mjs on 2026-12-08.
// The SPA imports src/web and src/shared; nothing else in the tree can change what it serves.
// Ignoring the rest takes the same count to 1,209.
// Node_modules and .git are ignored by Vite already, and are listed anyway.
export const DEV_BUNDLER_IGNORED = [
  '**/.local/**',
  '**/.env*',
  '**/.git/**',
  '**/node_modules/**',
  '**/dist/**',
  '**/measure/**',
  '**/docs/**',
  '**/tests/**',
  '**/desktop/**',
  '**/scripts/**',
  '**/.github/**',
  '**/src/server/**',
  '**/src/runtime/**',
  '**/src/providers/**',
  '**/src/ports/**',
];
