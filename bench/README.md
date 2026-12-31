# bench

Benchmarks that cannot run on the development box (1 vCPU, 1.99 GB RAM), run on
a GitHub runner instead (4 vCPU, 16 GB).

## What it answers

1. **Is thread tuning worth a config line?** The same short speech request at
   1 and at 4 threads: wall time, time to first audio, CPU% of one core, peak
   RSS, and how many OS threads the process actually holds.
2. **Does Qari-OCR fit anywhere?** On the dev box only Q3_K_M runs; Q4_K_M was
   killed by the OOM killer at 1.88 GB. On a runner the quants can be compared
   properly, with peak RSS and seconds per image.
3. **What does Lahgtna actually sound like?** 3.21 GB of fp32 weights against a
   1.99 GB dev box: it was killed at 1,764 MiB before it finished loading, which
   is the only reason we have never heard the one Egyptian-capable voice we
   found. This job loads it, speaks two sentences - one plain Egyptian, one with
   a Latin word inside - and uploads the wavs as artifacts. Peak RSS, seconds
   and real-time factor per sentence are printed beside them.

## How to run it

Actions -> **bench** -> Run workflow. It is `workflow_dispatch` only: it never
runs on a push, is not a required check, and must not be made one.

Inputs:

| input            | meaning                                                                                  |
| ---------------- | ---------------------------------------------------------------------------------------- |
| `benchmark`      | `server`, `qari`, `lahgtna` or `all`                                                     |
| `arch`           | the architecture the run claims, default `x86_64`; the run fails if `uname -m` disagrees |
| `threads`        | comma-separated thread counts, default `1,4`                                             |
| `quants`         | Qari GGUF quantisations to try, default `Q4_K_M,Q3_K_M`                                  |
| `model_revision` | bump it to force a fresh model download (cache key)                                      |

## What it will not tell you

- **No GPU.** Every number is CPU-only.
- **16 GB is a laptop, not a server.** Do not quote these as server figures.
- **The runner is ephemeral.** The first run after a cache eviction downloads
  about 4 GB of models; the cache step exists so later runs do not.
- **There is no audio output device.** Speech comes back as wav files in the
  artifacts, not as sound.

The workflow prints `nproc`, total RAM, the CPU model, `uname -m` and the
sha256 of every model file before any timing, and fails outright if the runner
has fewer than 4 cores, less than 8 GB, or an architecture other than the one
the run claims. A changed runner must not become a silently different number:
an arm64 runner would invalidate every figure in the table without changing a
single digit of it.

Lahgtna runs as its own job with its own requirements file, because
`chatterbox-tts` pins `transformers==5.2.0` and would fight the server
benchmark's dependencies in a shared environment.

## Files

| file               | what it does                                                                            |
| ------------------ | --------------------------------------------------------------------------------------- |
| `server.py`        | the mute-local server under test (copy; the benchmark measures the real HTTP endpoints) |
| `run_bench.py`     | starts the server at each thread count, measures speech, chat and OCR                   |
| `qari_bench.py`    | llama.cpp + Qari GGUF, peak RSS and seconds per quantisation                            |
| `lahgtna_bench.py` | chatterbox + Lahgtna, two Egyptian sentences, wav artifacts, RTF per sentence           |
| `make_sample.py`   | renders a phone-shaped Arabic sample screen when his real screenshots are not available |
| `fetch_models.py`  | downloads Nabra and waraqa into `bench/`, prints sizes and hashes                       |

## Honest limits of the sample image

`make_sample.py` renders a screen shaped like the settings screen in his app -
Arabic label, Latin value underneath, one grey secondary line - because that is
the case that matters. It is **not** his real screenshot, and OCR accuracy on it
is not comparable to the numbers measured on his own screen. When his
screenshots are available, pass one with `--image` to both scripts.
