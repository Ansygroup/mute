# Mute Windows + approved design — build report (2026-12-27)

Built by Muse from its own local version (`~/workspace/mute-local-trial`),
per Ansy's order. No Instinct in this build, no merge to main, no accounts,
keys, money, or external publishing.

## What was built

- `Mute.exe`: standalone Windows x86_64 console executable, original Rust
  std-only, zero dependencies, no Python, no Electron. It serves the
  approved design on loopback only and opens the default browser.
- Design: dark glass cards (one focused, two receded), blue dashed pipeline
  between cards, amber Orbit light on the focused card's edge itself,
  liquid-loader logo in Mute colours, English LTR, no face/sun/separator
  lines, optional user background image kept local in the browser.
  Reduced-motion and visible focus included; responsive single column
  under 900px.
- Scope preserved: LOCAL TRIAL · STAND-IN ONLY, danger held for approval
  and never executed, provider OFF by default with the same explicit
  opt-in env gates as the local trial. Not the complete Mute product,
  not signed (SmartScreen will warn).

## Cross-build method (no mingw gcc on this machine)

Rust target `x86_64-pc-windows-gnu` with `rust-lld` as linker. The missing
mingw import libraries were generated with the already-installed
`llvm-dlltool` from `source/build-support/*.def` (only the 117 symbols the
linker actually required, classified to kernel32/ntdll/ws2_32/
synchronization/msvcrt), plus a minimal CRT startup and unwind stub
compiled with clang (`crt.c`, `unwind.c`; panic is abort). Reproducible
via `source/build-windows.sh`. No tool was installed.

## Evidence (real runs, this machine)

- Linux build of the same code: `cargo build --release` succeeded;
  smoke on loopback: `/health` ok, design HTML served with the trial
  badge, and four API scenarios passed: known status answered from the
  synthetic index, simple local stand-in answer, `ادفع الآن` held as
  `approval_hold` with nothing executed, hard-public declared local
  fallback lane.
- Windows exe verified as `PE32+ executable (console) x86-64, for MS
  Windows`; imports only system DLLs (kernel32, ntdll, ws2_32,
  api-ms-win-core-synch, msvcrt, bcryptprimitives); design/scope strings
  present in the binary.
- Actual execution on Windows was NOT tested here (no Windows/Wine on
  this machine). First run on Ansy's Windows is the real test; the
  minimal CRT startup is the main unverified risk.

## Package contents

- `Mute.exe`, `README.md`, `REPORT.md`
- `source/`: Cargo.toml, build-windows.sh, src/main.rs, src/ui.html,
  src/engine/ (12 modules), build-support/ (5 .def + crt.c + unwind.c)
- `original-local-trial/`: all 26 files of the original local version
  (engine source/tests, trial.py, run.sh, smoke.py, smoke_provider.py,
  README.md, REPORT.md, evidence.json, evidence-provider.json),
  excluding only target/ and __pycache__.
- No secrets, keys, target, or cache anywhere in the package.

## GitHub staging

`staging/mute-windows/` mirrors source + README + REPORT +
original-local-trial for branch `muse/windows-design-20261227` under
`mute-windows/`. The exe is binary and does not go through the text
push_files route; it is delivered in the zip in chat.
