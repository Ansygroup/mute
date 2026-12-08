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
