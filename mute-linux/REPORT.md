# Mute Linux + approved design — build report (2026-12-27)

Built by Muse from the same source as the Windows version
(`~/workspace/mute-windows-design/source/`), per Ansy's order. No merge
to main, no accounts, keys, money, or external publishing in this build.

## What was built

- `mute`: standalone Linux x86_64 ELF executable, original Rust std-only,
  zero dependencies, no Python, no Electron. It serves the approved
  design on loopback only and opens the default browser via `xdg-open`.
- Design: dark glass cards (one focused, two receded), blue dashed
  pipeline between cards, amber Orbit light on the focused card's edge
  itself, liquid-loader logo in Mute colours, English LTR, no face, sun,
  or separator lines, optional user background image kept local in the
  browser. Reduced-motion and visible focus included.
- UI copy corrected from "Windows trial" to "Linux trial" for this build.
- Scope preserved: LOCAL TRIAL · STAND-IN ONLY, danger held for approval
  and never executed, provider OFF by default with the same explicit
  opt-in env gates as the local trial. Not the complete Mute product.

## Evidence (real run, this machine)

- `cargo build --release` succeeded (51 pre-existing dead-code warnings).
- Binary run on loopback port 18770 with `MUTE_NO_OPEN=1`:
  - `GET /health` → `{"ok":true,"scope":"local-trial-stand-in"}`
  - `GET /` served the design HTML with the LOCAL TRIAL badge and
    "This Linux trial" copy.
  - Four API scenarios passed: known status answered from the synthetic
    index (`known-index`), simple local stand-in (`simple_local`),
    `ادفع الآن` held as `approval_hold` with nothing executed, and
    hard-public declared local fallback (`local-fallback`).
- `screenshot.png` is a real 1440x900 screenshot of the running Linux
  build, taken with the locally installed Chromium headless shell.
  No mock image was made.
- Binary: 560,120 bytes, sha256
  `50d9461d053d9381983243f17ac2de48c5db72a9795be261b02b18b9b6c1a0f8`.
- Screenshot: 606,440 bytes, sha256
  `1fdae1f4e7e43074da980d0e5b97d50c90b515384b24864ab17bc5ebab667587`.

## Package contents

- `mute`, `screenshot.png`, `README.md`, `REPORT.md`
- `source/`: 26 files — Cargo.toml/lock, build-linux.sh,
  build-windows.sh, src/main.rs, src/ui.html, src/engine/ (13 modules),
  build-support/ (Windows cross-build support kept from the shared source)
- `original-local-trial/`: all 26 files of the original local version,
  excluding only target/ and __pycache__.
- No secrets, keys, target, or cache anywhere in the package.

## GitHub staging

`staging/mute-linux/` mirrors README + REPORT + source +
original-local-trial for branch `muse/linux-design-20261227` under
`mute-linux/`, with `staging-paths.bin` as the manifest. The binary and
screenshot are not text and do not go through push_files; they are
delivered in the tar.gz in chat.
