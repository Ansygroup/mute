#!/bin/sh
# Builds and runs the current model. Prints its own held-out metrics, its
# decision latency, and writes data.json (the training set, the 68 held-out
# cases and the 200-case safety set) for the Python experiment.
set -e
cd "$(dirname "$0")"
cargo build --release
./target/release/zero-judge-harness
cp data.json ../data.json
