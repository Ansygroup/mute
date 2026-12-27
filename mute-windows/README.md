# Mute for Windows — local trial with the approved design

Single standalone `Mute.exe` (x86_64, no Python, no Electron, no installer).
Original Rust, std only, zero dependencies, built from Muse's local Mute
version with the approved dark-glass design: three glass cards, blue dashed
pipeline, amber Orbit on the focused card's edge, liquid-loader logo,
English LTR, optional local background image.

## Run

1. Double-click `Mute.exe`. Windows SmartScreen may warn because the exe is
   **unsigned** — choose "More info" then "Run anyway" only if you trust
   this file's sha256 from the report.
2. It opens `http://127.0.0.1:8765` in your default browser (next free
   loopback port if busy). Keep the console window open; Ctrl+C stops it.
3. Optional: `MUTE_PORT=9000`, `MUTE_NO_OPEN=1` environment variables.

## Honest scope

LOCAL TRIAL · STAND-IN ONLY. No real model, account, WhatsApp/Telegram
channel, publishing, or money action. Danger requests are held for approval
and never executed. A provider is used only if you explicitly opt in with
`MUTE_PROVIDER_HTTP=1` plus your own key slot and model config in the
environment (same gates as the local trial; keys never enter chat/code).
This is not the complete Mute product.

## Contents

- `Mute.exe` — the Windows app.
- `source/` — full Windows source (engine + design UI + build support).
- `original-local-trial/` — all 26 files of Muse's original local version.
- `REPORT.md` — evidence, hashes, limits.
