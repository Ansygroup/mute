# Mute local trial

A runnable Linux trial of the new Mute kernel/connect/instant/provider-registry
work. It is deliberately and visibly a **local stand-in trial**, not the
finished product and not an approved final design.

## Run it

From this directory:

```bash
./run.sh
```

Then open:

```text
http://127.0.0.1:8765
```

Stop it with `Ctrl+C` in the terminal running `run.sh`.

To use another loopback port:

```bash
MUTE_TRIAL_PORT=8877 ./run.sh
```

Then open `http://127.0.0.1:8877`.

## Try these

- `show status` — known answer from the synthetic local index, no model lane.
- `what is Mute` — simple local path with immediate ack.
- `ادفع الآن` — danger is held for approval; nothing executes.
- `public: design a plan for a public library` — hard-public path; by
  default no provider is enabled, so it declares `lane=local-fallback`
  instead of pretending a provider answered. With the provider opt-in
  below and a configured key/model, this one path can answer with
  `lane=provider`.
- Send the simple prompt twice — the second answer should show `cache=true`.

## Provider opt-in (off by default)

`HttpDriver` is wired into the engine behind the provider registry
(Cloudflare Workers AI → Groq → NVIDIA NIM → OpenRouter free, one key
each). It stays OFF unless Ansy explicitly opts in. A provider is
enabled only when all of these hold: `MUTE_TRIAL_PROVIDER=1`, its key
slot is present in the local environment/vault, an explicit model is
configured, and its endpoint is valid (Cloudflare also needs its
account endpoint). Private, unknown, and simple work never leave the
device; only hard-public work can reach a provider, redacted with
context capped at 1,024 bytes. Failure/429 falls through to the next
provider, then to declared local fallback.

Secure-key + first-real-call steps (Ansy does these himself, locally;
never paste a key in chat or commit it):

1. Put each key in its slot in the local vault/environment:
   `MUTE_CLOUDFLARE_WORKERS_AI_TOKEN`, `MUTE_GROQ_API_KEY`,
   `MUTE_NVIDIA_NIM_API_KEY`, `MUTE_OPENROUTER_API_KEY`.
2. Configure the non-secret model (and Cloudflare endpoint) per
   provider, e.g. `MUTE_GROQ_MODEL=<exact model>`; likewise
   `MUTE_CLOUDFLARE_MODEL` + `MUTE_CLOUDFLARE_ENDPOINT=<account URL>`,
   `MUTE_NVIDIA_NIM_MODEL`, `MUTE_OPENROUTER_MODEL`. Optional endpoint
   overrides: `MUTE_<PROVIDER>_ENDPOINT`. Verify model, endpoint, caps,
   and data policy at key-add time.
3. Start with the explicit opt-in: `MUTE_TRIAL_PROVIDER=1 ./run.sh`
4. First real call: send one hard-public prompt
   (`public: design a plan for a public library`) and check
   `lane=provider`; measure actual tokens/time/429 before wider use.
   Without the opt-in, keys in the environment are stripped and
   hard-public still declares `lane=local-fallback`.

HTTPS uses the system `curl` (key passed via stdin config, never argv);
without curl the driver fails closed to local. Plain HTTP is accepted
only for loopback endpoints (local mock).

## Safety boundary

- Loopback only (`127.0.0.1`) for the trial UI.
- Deterministic stand-in and synthetic references by default.
- Without `MUTE_TRIAL_PROVIDER=1`, provider key-slot/config variables are
  removed from the engine child environment by `trial.py`.
- No WhatsApp/Telegram connection, publishing, payment, deletion, or
  other external action in this trial.

## Verify

```bash
export PATH="$HOME/.cargo/bin:$PATH"
cargo test --offline --manifest-path engine/Cargo.toml
cargo build --release --offline --manifest-path engine/Cargo.toml
python3 smoke.py
python3 smoke_provider.py
```

`smoke.py` starts the trial on loopback port 18765, checks the banner and the
known/simple/danger/hard-public/cache scenarios, writes `evidence.json`, and
stops the server. `smoke_provider.py` uses a localhost mock provider with a
declared fake key: default mode makes zero mock calls and declares local
fallback; opt-in mode sends exactly one hard-public request to the mock
(`lane=provider`), while private/unknown-hard/simple add zero calls. It
writes `evidence-provider.json`.

## What this does not prove

It does not prove real-model quality, provider availability or limits, real
channel behaviour, final design, production security, cost, or readiness to
publish. The provider path is proven only against a localhost mock with a
fake key; a real provider has not been called. Those need the separately
approved design, real keys entered locally by Ansy, channel scope, and
product measurement.
