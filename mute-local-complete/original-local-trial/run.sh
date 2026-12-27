#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"

export PATH="$HOME/.cargo/bin:$PATH"
if ! command -v cargo >/dev/null 2>&1; then
  echo "Rust/Cargo is required for this local trial." >&2
  exit 1
fi

# The copied kernel has zero dependencies; --offline prevents downloads.
cargo build --release --offline --manifest-path engine/Cargo.toml
exec python3 trial.py --port "${MUTE_TRIAL_PORT:-8765}"
