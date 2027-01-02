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

## The floor tier decides

Ahmed's rule: legendary on the weakest hardware, not the strongest. A 16 GB
runner saying a model is fine is exactly the number that misleads, because his
floor is not 16 GB.

`bench/floor.py` re-runs the same requests at **2 threads under a 4 GB memory
cap** and gives one verdict per model:

| verdict             | meaning                                                                      |
| ------------------- | ---------------------------------------------------------------------------- |
| `runs`              | finished inside the cap, inside the product's speed threshold, with headroom |
| `runs but too slow` | finished, but slower than the threshold below                                |
| `does not fit`      | killed, or peaked above 85% of the cap                                       |

Thresholds, defined in one place in `floor.py`, are perception-shaped because
Ahmed's standard is instant reply and instant vision:

| line              |  threshold | why                                          |
| ----------------- | ---------: | -------------------------------------------- |
| screen perception | **200 ms** | the "instant vision" line                    |
| first audio       | **300 ms** | the "instant reply" line                     |
| first chat token  |     500 ms | unmeasurable today: there is no writer model |

### Instant vision is measured on the path, not the model

Full-screen OCR can never be instant, so the script measures three numbers per
screen and decides the vision verdict on the first two:

| path               | what it is                                                                                      |
| ------------------ | ----------------------------------------------------------------------------------------------- |
| accessibility tree | parse the hierarchy, find the control by text - the cheap path                                  |
| changed region OCR | only the rectangle that differs between two screens                                             |
| full-screen OCR    | the cold-start path, labelled as such so nobody optimises it or quotes it as perception latency |

The accessibility timing excludes the platform dump call, which dominates on a
real device and cannot be measured on a machine with no device attached. The
script also measures the **path floor** - the cost of an OCR call before it
reads anything, taken on a 16x16 crop - because that is what tells you whether
a slow path is the model or the plumbing.

The verdict is about **behaviour**, not weights. The floor tier has to hear
(transcribe), see (OCR), think and answer (chat) and speak (TTS). A tier that
can see but not answer is a fail, not a partial pass. The script prints a
capability table and one overall line.

There is **no GPU column**: there is no GPU on the runner, he is not buying
hardware, and a GPU number would be fiction.

### The cap is labelled, because the mechanisms are not equivalent

1. `systemd-run --scope -p MemoryMax=4G` - a real cgroup, limits resident
   memory. Preferred.
2. No cap, when the runner does not allow cgroups - the run says
   `running UNCAPPED` and the verdict is then about that machine, not the floor.
   An RLIMIT_AS fallback was deliberately not used: torch reserves far more
   address space than it touches, so an address-space cap would report a false
   "does not fit".

If the machine running the bench is itself below the floor, the script says so:
a pass there is a pass at the floor, a fail there does not prove failure at it.

## One definition of the hardware profile

`bench/hwprofile.py` is the only place that decides what machine this is:
cores, total RAM, arch, battery presence, GPU device nodes, and the tier
(`floor` / `standard` / `above`) with the floor definition it was judged
against. The server serves it at `GET /v1/profile` and the bench prints it, so
the chameleon's input has one definition rather than two that drift.

## A defect worth remembering

The hardware profile module was first called `profile.py`, which shadows
Python's own `profile` module. It broke the model load with
`module 'profile' has no attribute 'run'` - torch or kokoro imports the stdlib
one. Renamed to `hwprofile.py`. That class of bug only appears when the module
is imported by the thing under test, which is the argument for one shared
definition rather than a copy in each script.

## The tongue: what ships, and what is an upgrade

Ahmed relaxed the dialect requirement: any Arabic is acceptable, so the default
voice is the **smallest Arabic voice that passes the floor**, not the only
Egyptian one.

| voice                | size on disk | role                                          | measured on the floor tier           |
| -------------------- | -----------: | --------------------------------------------- | ------------------------------------ |
| **Nabra-82M**        |       327 MB | **default** - smallest Arabic voice that runs | first audio 0.63 s, peak RSS 1.70 GB |
| SILMA-TTS            |       651 MB | candidate default if it measures better       | not yet measured locally             |
| Lahgtna (chatterbox) |      3.21 GB | **optional upgrade, 6 GB+ only**              | does not fit a 4 GB floor            |

Lahgtna stays in the suite even though it does not ship by default: it is the
only Egyptian voice we have, and its number is what **dialect costs** - about
3.2 GB of weights against 327 MB. That is worth having on the record, and it is
also why it is the teacher for the brain's dialect rather than the shipped
voice. It is not a candidate for the default at any point below 6 GB.

The speak verdict is reported on its own terms for whichever voice is the
default. Nabra currently **fails** the 300 ms instant-reply line at 0.63 s on a
1-core machine, and the cached filler (1.4 ms) is what covers the gap. The
model does not get faster because the filler exists; the verdict says so.

## The Latin repair is a speech concern, not a screen concern

Two different problems happen to share a tool, so nobody removes it twice:

- **Screen path**: the Tesseract Latin pass repairs OCR output. It costs 85 ms
  per Latin line, so perception reads should skip it (`latin_pass: false`) and
  leave the repair to the cold path.
- **Speech path**: TinyASR transliterates English words inside Arabic speech
  into Arabic script - «Notes» comes back «نوتس», measured on our own clip. That
  repair is a small dictionary over the app's own vocabulary (Notes, live,
  deepseek, en-US, ar-JO) and it must stay on the speech path.
