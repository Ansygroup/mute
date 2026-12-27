# Mute for Linux — local trial with approved design

Standalone Linux x86_64 executable, original Rust, std only, zero
dependencies. No Python, no Electron.

## Run

```sh
chmod +x ./mute
./mute
```

Mute serves the approved dark-glass design on loopback only
(`http://127.0.0.1:8765`, or the next free port) and opens it in your
default browser. Keep the terminal open; press Ctrl+C to stop.

- `MUTE_PORT=9000 ./mute` chooses the starting port.
- `MUTE_NO_OPEN=1 ./mute` does not open a browser.

## Scope, honestly

LOCAL TRIAL · STAND-IN ONLY. Synthetic references and a deterministic
stand-in. No real model, provider key, account, WhatsApp/Telegram
connection, publishing, or money action by default. Danger requests are
held for approval and never executed. Provider calls stay off unless the
same explicit opt-in environment gates as the original local trial are
configured locally by the owner; keys never belong in chat or code.

This is not the complete Mute product.

## Contents

- `mute` — Linux x86_64 binary
- `screenshot.png` — real screenshot of the running Linux build
- `source/` — complete Rust source and build scripts
- `original-local-trial/` — all 26 files of Muse's original local version
- `README.md`, `REPORT.md`
