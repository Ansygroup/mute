#!/bin/sh
set -eu
cd "$(dirname "$0")"
cargo build --release
cp target/release/Mute ../mute
chmod +x ../mute
