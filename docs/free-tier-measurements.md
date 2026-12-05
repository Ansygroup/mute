# Free-tier provider measurements

Method and results for the free-LLM router (step 5 of the free-tier plan).
Every number below is either **measured** (with date, tool and sample size) or
**documented** (from the provider's own pages, unverified). Nothing here is a
commitment; free tiers change without notice.

## Method

`scripts/free-tier-probe.mjs` sends N identical tiny chat completions to each
provider and records HTTP status, latency, error type and rate-limit headers.
Keys come from environment variables only and are never printed or logged.
Quotas are never probed to exhaustion on purpose; exhaustion numbers come from
observed 429 responses and provider documentation.

## Measured 2026-12-05 (10 probes per provider, from a shared-IP host)

| Provider | Model | Keyless | Success | 429s | Latency p50 / p95 | Notes |
|---|---|---|---|---|---|---|
| opencode-zen | mimo-v2.6-flash-free | yes | 0/10 | 10/10 | n/a | `FreeUsageLimitError` on every call, `retry-after: 85210` (~23.7 h). Shared-IP quota fully exhausted: keyless opencode-zen is unusable from shared egress. |
| pollinations | openai-fast (anonymous tier) | yes | 10/10 | 0/10 | 211 ms / 637 ms | No rate-limit headers returned. Anonymous tier exposes exactly one model (`GET /models`). |

## Documented (unverified)

- pollinations anonymous tier: rate-limited per IP (documented as roughly one
  request every few seconds); anonymous tier serves one chat model.
- groq, cerebras, Google Gemini, OpenRouter `:free`: all require a free API
  key; per-key daily/minute quotas are published by each provider. Not
  measured here (no keys in this environment).
- Ollama local fallback: latency depends on the user's hardware and model
  size; must be measured on target hardware, not assumed.

## Conclusions for the router

1. No single keyless provider is reliable alone: opencode-zen failed 100% from
   a shared IP while pollinations succeeded 100% in the same window. Failover
   across providers is mandatory.
2. Shared-IP quotas make any keyless provider's availability
   install-dependent; the router must treat 429 + `retry-after` as a normal
   state and move on.
3. Keyed free tiers (groq, cerebras, gemini, openrouter) are the next
   measurement target once keys exist in the environment; the probe script
   already covers them.

## Measured 2026-12-06 (keyed free tiers, real keys from the owner's vault)

Run through Mute's own gateway code (`registerFreeTierGateway` with a chain built
from `freeTierChain`), one request per provider, prompt "Reply with the single
word: OK", 128 max tokens. Harness: `scripts/free-tier-chain-proof.ts`.
Keys came from the environment and were never printed or logged.

| Provider | Model | Status | Reply | Latency |
|---|---|---|---|---|
| groq | openai/gpt-oss-20b | 200 | OK | 238–253 ms |
| gemini | gemini-2.5-flash | 200 | OK | 542–688 ms |
| openrouter-free | baidu/ernie-5.5-flash-preview:free | 200 | OK | 574 ms |

Model ids retired since the 2026-12-05 list and replaced in the chain:
Groq `llama-3.1-8b-instant` (absent from `/models`), Gemini `gemini-2.0-flash`
(absent), OpenRouter `meta-llama/llama-3.3-8b-instruct:free` (absent).
`gemini-3.8-flash` answered 503 (high demand) for this key on the same day, so
the chain uses 2.5 Flash.

### Failover measured the same day

Chain `[groq, gemini, openrouter-free]` with a deliberately invalid Groq key:

- Request 1: Groq answered 401, the gateway moved to Gemini in the same request and returned 200 "OK" in 688 ms.
- Request 2: Groq was out of the chain (auth cooldown, 15 minutes, `AUTH_COOLDOWN_MS`); Gemini served in 542 ms without retrying Groq.

### GitHub Models: retired, not connectable

GitHub retired the GitHub Models inference API on 2026-07-30; the playground,
catalog, inference API and BYOK are gone for every customer
(<https://docs.github.com/en/github-models>,
<https://github.blog/changelog/2026-07-30-github-models-is-now-retired/>).
The owner's GitHub Models token therefore cannot serve requests, and the chain
does not include it.

### Hugging Face Inference Providers: tested, not usable with the vault token

The `ansyvideo` token lists the router's models (`GET /v1/models` → 200, 101
models) but every chat completion answers 403: "This authentication method does
not have sufficient permissions to call Inference Providers". A token with the
Inference Providers permission would be a candidate for the slot GitHub Models
left; it is not in the chain today.

## Model ids rot faster than keys

A provider that removes a model id breaks the chain even though its key is
still valid: the request reaches the provider and comes back 404 or 400. This
already happened to three entries on 2026-12-06 (Groq `llama-3.1-8b-instant`,
Gemini `gemini-2.0-flash`, OpenRouter `meta-llama/llama-3.3-8b-instruct:free`).
When the chain starts failing, review the model ids against each provider's
live `/models` list before touching the keys.

## Added providers, 2026-12-06

| Provider | Model | Result | Latency |
|---|---|---|---|
| Cloudflare Workers AI | @cf/ibm-granite/granite-4.0-h-micro | token authenticated and listed 52 models; inference answered 429 "you have used up your daily free allocation of 10,000 neurons" | 0.10-0.13 s for the 429 |
| Mistral | mistral-small-latest | not called: the vault key needs the owner's sandbox approval | n/a |
| Cerebras | llama3.1-8b | not called: no key in the vault | n/a |

The Cloudflare free allocation is per account per day, so the provider returns
429 today and is expected to serve again after the daily reset. The chain
treats that as a normal 429: it cools the provider down and moves on.

Ollama stays last on `127.0.0.1:11434` with `qwen3:0.6b` (override with
`FREE_TIER_OLLAMA_MODEL`). The gateway probes `/models` at startup and every
minute; while Ollama is not running the provider is skipped, not an error.
