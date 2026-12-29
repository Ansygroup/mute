# mute-windows-hand

The Windows hand is the Rust crate in this repository, at `windows-client/`: `mute-windows-hand`
0.1.0, licensed MIT. The licence text is [LICENSES/MIT.txt](../../LICENSES/MIT.txt), and the
copyright holder for this crate is Ansygroup.

## What it is today

The crate is the transport only. `src/lib.rs` answers `initialize`, `tools/list` and `tools/call`
over stdio and refuses every other method by name; `src/main.rs` is the loop. Its tools answer
`not implemented in this build`. `.github/workflows/windows-client.yml` runs `cargo test` on
`windows-latest`, and that is the only job that touches it.

## What ships today

It is not in the published build. `desktop/scripts/build-windows.mjs` stages the Electron app and
the runtime, `desktop/scripts/windows-installer.nsi` packages that folder, and neither runs
`cargo build`; the published `mute-Setup-x64.exe` for 0.10.26 contains `mute.exe`,
`resources/agent-desktop/agent-desktop.exe` and the engine, and no binary built from this crate.

When a build step starts packaging it, this record changes with it: the section above says it
ships, the installer carries this file, and `THIRD-PARTY-NOTICES.md` names it.

## Its dependencies

`serde_json` 1, dual-licensed MIT OR Apache-2.0. No `Cargo.lock` is committed, so the versions the
build resolves are not pinned by the repository; the day the crate ships, the lockfile and the
crate list that goes with it are part of what this record has to name.
