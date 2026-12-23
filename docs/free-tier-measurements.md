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

| Provider     | Model                        | Keyless | Success | 429s  | Latency p50 / p95 | Notes                                                                                                                                                      |
| ------------ | ---------------------------- | ------- | ------- | ----- | ----------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| opencode-zen | mimo-v2.6-flash-free         | yes     | 0/10    | 10/10 | n/a               | `FreeUsageLimitError` on every call, `retry-after: 85210` (~23.7 h). Shared-IP quota fully exhausted: keyless opencode-zen is unusable from shared egress. |
| pollinations | openai-fast (anonymous tier) | yes     | 10/10   | 0/10  | 211 ms / 637 ms   | No rate-limit headers returned. Anonymous tier exposes exactly one model (`GET /models`).                                                                  |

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

| Provider        | Model                              | Status | Reply | Latency              |
| --------------- | ---------------------------------- | ------ | ----- | -------------------- |
| groq            | openai/gpt-oss-20b                 | 200    | OK    | 238–253 ms           |
| gemini          | gemini-2.5-flash                   | 200    | OK    | 542–688 ms           |
| openrouter-free | baidu/ernie-5.5-flash-preview:free | 404    | gone  | 574 ms on 2026-12-06 |

Model ids retired since the 2026-12-05 list and replaced in the chain:
Groq `llama-3.1-8b-instant` (absent from `/models`), Gemini `gemini-2.0-flash`
(absent), OpenRouter `meta-llama/llama-3.3-8b-instruct:free` (absent).

On 2026-12-07 OpenRouter's free slug `baidu/ernie-5.5-flash-preview:free`
answered 404 "This model is unavailable for free. The paid version is available
now", and `GET /api/v1/models` lists only the paid `baidu/ernie-5.5-flash-preview`.
No OpenRouter key exists here, so a replacement free slug could not be proven to
answer 200, and the line was removed rather than guessed. The chain is Groq,
Gemini and Pollinations; the FreeLLMAPI sidecar and Ollama are local services.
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

### Regolo: a 30-day trial, not a free tier (measured 2026-12-07)

Regolo (`regolo.ai`, EU-hosted, OpenAI-compatible at `https://api.regolo.ai/v1`)
was checked before wiring it into the chain. The endpoint is real and the API
shape fits. The free part does not: what Regolo calls free is a 30-day trial,
once per subscriber, then pay-as-you-go.

Measured from this host on 2026-12-07:

| Call                                | Result                                                                                 |
| ----------------------------------- | -------------------------------------------------------------------------------------- |
| `GET /v1/models`                    | 200 in 478 ms, 18 models, each with a `usage_multiplier` (gpt-oss-20b x0.5, glm5.2 x5) |
| `POST /v1/chat/completions`, no key | 401 `Authentication Error, No api key passed in.` in 472 ms                            |

Read from the provider's own pages (`regolo.ai/pricing`, `regolo.ai/faq`,
`regolo.ai/llms.txt`) the same day:

- Free trial: 30 days, 1M tokens per day, all Core models, no credit card, and
  it "can only be enjoyed one time by each Subscriber".
- After 30 days the account moves to pay-as-you-go. No automatic charge, but
  the free capacity is gone.
- Zero data retention, no retraining, EU infrastructure.

A trial is not a free tier, so Regolo stays out of the chain: this project takes
no paid key, and a route that stops answering after 30 days is a dead hop the
router would learn to skip anyway. The same reasoning already keeps Mistral out
(402, needs a subscription) and Cerebras (card at signup).

Wiring it later is one entry in `freeTierChain` behind `REGOLO_API_KEY`: the
chain already skips a provider whose key is unset, so the entry would stay inert
until someone supplies a trial key, and would fail over when the trial ends.

The entry was removed from `freeTierChain` on 2026-12-07 so the code and this
document say the same thing: it had been wired while no key existed, which cost
a failed hop on every request that reached it. Its base URL stays in
`freeTierBaseUrls` (`src/shared/free-tier.ts`), so bringing it back is one entry
again.

## Model ids rot faster than keys

A provider that removes a model id breaks the chain even though its key is
still valid: the request reaches the provider and comes back 404 or 400. This
already happened to three entries on 2026-12-06 (Groq `llama-3.1-8b-instant`,
Gemini `gemini-2.0-flash`, OpenRouter `meta-llama/llama-3.3-8b-instruct:free`).
When the chain starts failing, review the model ids against each provider's
live `/models` list before touching the keys.

## Added providers, 2026-12-06

| Provider              | Model                               | Result                                                                                                                           | Latency                 |
| --------------------- | ----------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- | ----------------------- |
| Cloudflare Workers AI | @cf/ibm-granite/granite-4.0-h-micro | token authenticated and listed 52 models; inference answered 429 "you have used up your daily free allocation of 10,000 neurons" | 0.10-0.13 s for the 429 |
| Mistral               | mistral-small-latest                | not called: the vault key needs the owner's sandbox approval                                                                     | n/a                     |
| Cerebras              | llama3.1-8b                         | not called: no key in the vault                                                                                                  | n/a                     |

The Cloudflare free allocation is per account per day, so the provider returns
429 today and is expected to serve again after the daily reset. The chain
treats that as a normal 429: it cools the provider down and moves on.

## Re-checked 2026-12-07 (12:04-12:05 EET, this host, one real request each)

| Provider              | Model                               | Result     | Detail                                                                                                   |
| --------------------- | ----------------------------------- | ---------- | -------------------------------------------------------------------------------------------------------- |
| groq                  | openai/gpt-oss-20b                  | 200        | 191 ms; the reply was cut at `max_tokens: 32` by the model's reasoning, the response echoed the model id |
| pollinations          | openai-fast (served as gpt-oss-20b) | 200        | 306 ms, `user_tier: "anonymous"`, no key                                                                 |
| cloudflare-workers-ai | @cf/ibm-granite/granite-4.0-h-micro | 429        | "you have used up your daily free allocation of 10,000 neurons", 153 ms                                  |
| regolo                | gpt-oss-20b                         | not called | no key in the vault, and no key is the reason the entry is gone                                          |

The Cloudflare allocation was already spent at 12:05 EET, so on this account it
is not a member of the text pool today. The account's Workers AI allocation is
shared with the blog image pipeline (`Ansygroup/ai-blog`,
`scripts/phase2/cover.py`, model `@cf/black-forest-labs/flux-1-schnell`), which
its own docstring notes: "Cloudflare Workers AI's free allocation is a daily cap
shared by everything on the account". A 429 here therefore says something else
on the account spent the day's neurons, not that the text chain is misconfigured.

Cloudflare left `freeTierChain` on 2026-12-07 for that reason. Read from the
account's own Workers AI usage page over the previous 24 hours (2026-12-06
10:00Z to 2026-12-07 10:10Z):

| Model                                 | Requests | Neurons       |
| ------------------------------------- | -------- | ------------- |
| @cf/black-forest-labs/flux-1-schnell  | 96       | 21.72k        |
| @cf/meta/llama-3.1-8b-instruct-fast   | 2        | 12.49         |
| @cf/ibm-granite/granite-4.0-h-micro   | 2        | 0 (both 429)  |
| @cf/black-forest-labs/flux-2-klein-4b | 1        | counted above |

The free allocation is 10,000 neurons per day, so the image generations used
2.17x the day's allowance while every text request on the account together used
12.49 neurons. The only code in the organisation that calls `flux-1-schnell` is
the blog cover pipeline (`Ansygroup/ai-blog`, `scripts/phase2/cover.py`), whose
own docstring notes that Cloudflare's free allocation is "a daily cap shared by
everything on the account". On this account Cloudflare Workers AI is an image
provider, not a text provider: a text hop there only costs a failed request, so
the entry is out of the chain. No free image chain exists in this project yet;
when one is built, the model id and base URL above are what it should start from.

Ollama stays last on `127.0.0.1:11434` with `qwen3:0.6b` (override with
`FREE_TIER_OLLAMA_MODEL`). The gateway probes `/models` at startup and every
minute; while Ollama is not running the provider is skipped, not an error.

## FreeLLMAPI as an optional first hop (2026-12-06)

Reviewed from its code at github.com/tashfeenahmed/freeLLMAPI (MIT), then run
locally on port 3001 with the owner's Groq, Google AI Studio and OpenRouter keys.
It is not required: when it is down or `FREELLMAPI_KEY` is unset, the chain
starts at Groq as before.

What its code actually does:

- Per-key failover. Cooldowns are stored per (platform, model, key) in
  `rate_limit_cooldowns`, the fallback loop keeps a skip set of
  `platform:modelId:keyId`, and a key that fails is benched across every model of
  its platform (`server/src/lib/fallback-loop.ts`).
- Per-key quota accounting for requests and tokens in `rate_limit_usage`
  (platform, model_id, key_id, kind `request` or `tokens`), against the
  rpm/rpd/tpm/tpd limits on the `models` table (`server/src/services/ratelimit.ts`).
  Google's daily window resets at Pacific midnight; the others slide 24 hours.
- Restart-safe counters: they are SQLite rows in `server/data/freeapi.db` and are
  read back per request. Only in-flight leases live in memory.
- Quotas learned from provider headers are kept per (platform, key, pool, metric)
  in `provider_quota_state`.
- Its model catalog is fetched from api.freellmapi.co and verified against a
  pinned Ed25519 key. A Premium license gets the live tier every 2-3 days; a free
  install gets the monthly snapshot.

Measured here, real requests with the same vault keys:

| Case                                  | Result                                                                                                                 |
| ------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| Mute gateway, FreeLLMAPI first        | 200 "OK" in 15.9 s                                                                                                     |
| Its own proxy, `model: "auto"`        | 200 "OK" in 8.3 s, served by qwen/qwen3.8-27b, after `X-Fallback-Trail: google/gemini-3.8-flash key1=empty_completion` |
| FreeLLMAPI stopped, same Mute request | served by Groq directly in 0.33 s; its step recorded a network error and the chain moved on                            |

Tradeoffs: its responses carry headers naming the platform, the model and the
key index (`X-Fallback-Trail`, `X-Fallback-Attempts`), so it cannot be shown to
a customer as-is; it is a second service in compose with its own SQLite volume;
its free catalog snapshot can lag providers by up to a month; and its retry
ladder costs seconds before an answer. In exchange it rotates several keys per
platform and tracks rpm/rpd/tpm/tpd per key. Our chain now keeps per-key
request and token counters of its own (next section), so that part is no longer
a reason to run it.

## Adding a provider to the chain

A provider joins the chain only after it answers a real request through the
gateway, not because its documentation promises a free tier. In order:

1. Measure it with `scripts/free-tier-chain-proof.ts --providers <name>` and put
   the real latency and status in the table above. A provider that has not
   answered is written down as unmeasured, never as fast.
2. Give it a place in the order by measured speed, and keep it out of the chain
   while its key is unverified. Keys come from environment variables only.
3. Let the startup self-check pass for it. The self-check is the gate, not a
   formality: a step whose model the provider no longer serves is dropped from
   the chain for 24 hours automatically, logged and persisted in
   `free_tier_state`, so a dead model id cannot sit in the chain answering 404.
4. Re-run the self-check after any provider model-list change. Model ids rot
   faster than keys.

A provider whose free tier turns out to need a subscription (Mistral, measured
402 `billing_no_api_budget_configured`) or a card at signup (Cerebras) stays out
of the chain and is recorded here with the measurement that decided it.

## Router behaviour added 2026-12-06 (taken from FreeLLMAPI's ideas)

- **Counters and cooldowns are per (provider, model, key).** `keyEnv` may hold
  several keys separated by commas; each gets a stable id (first 8 hex of its
  SHA-256) and its own counters for requests and tokens, plus its own cooldown.
  One rejected key no longer takes its provider out of the chain: measured with
  a bad Groq key first in the list, the good key served both requests
  (297 ms, 246 ms) while the bad one sat in a 15-minute auth cooldown.
- **The counters survive a restart.** `src/server/free-tier/state-store.ts`
  writes every attempt to `free_tier_usage (provider, model, key_id, kind,
tokens, at)` and every cooldown or retired model to `free_tier_state`, then
  hydrates the router from those rows at boot. Without a database it falls back
  to memory only.
- **Self-check at startup.** The gateway sends one tiny request per chain step
  before serving. A 404, `model_not_found`, `end_of_life`, `decommissioned` or
  a "retired" message takes that model out of the chain for 24 hours, logs it
  and persists it. No external catalog is consulted.
- **A spent daily quota is a cooldown, not a failure.** A 429 cools the key for
  the window the provider names (`retry-after`) or one minute, records the
  reason as `quota`, and leaves the rest of the chain usable. Cloudflare
  Workers AI is the live example: its 10,000 free neurons per day were spent,
  so it answered 429 and is expected back after the daily reset.
- **Cerebras is deferred, not wired**: its signup asks for a card, and this
  project takes no paid key.

## Measured end to end on main (2026-12-06, 02:00 EET)

Driven through `registerFreeTierGateway` and the real `/v1/chat/completions`
handler on `ef74c4d`, not by calling providers with curl.

| What                                          | Result                                                   |
| --------------------------------------------- | -------------------------------------------------------- |
| Startup self-check, total                     | 857 ms                                                   |
| groq step                                     | 168 ms                                                   |
| gemini step                                   | 628 ms (its own step about 460 ms)                       |
| pollinations step                             | 857 ms (its own step about 230 ms)                       |
| Normal request, 6 real requests, groq serving | p50 164 ms, 102-226 ms, all 200 "OK"                     |
| First request after boot                      | 216 ms                                                   |
| Failover request, rejected groq key first     | 502-570 ms, p50 530 ms, served by gemini                 |
| gemini alone at the same moment               | p50 529.5 ms (499-647 ms)                                |
| Cost of the failed first hop                  | about 75 ms; a rejected groq key answers 401 in 74-82 ms |

Unconfigured providers (freellmapi, openrouter, cloudflare) cost no time at
startup: the self-check skips them before any request. Ollama is probed and
skipped while it is not running. The numbers to watch when this is re-measured
are the self-check total and the normal p50; the failover cost should stay
close to one rejected round trip.

## Model health, measured 2026-12-06

A model can disappear without its key changing: the provider retires the id, or
the project closes. Mute checks for that on its own and keeps answering.

- **A probe runs every 15 minutes** (`PROBE_INTERVAL_MS` in
  `src/server/free-tier/gateway.ts`) over every configured model in the chain,
  plus once at startup. Each result is stored as a row in `free_tier_probe`
  (provider, model, ok, status, reason, latency_ms, checked_at) and kept for seven days.
- **A removed model leaves the chain for 24 hours**: a 404, `model_not_found`,
  `end_of_life`, `decommissioned` or "has been retired" answer retires that
  model, logs it, and persists the retirement in `free_tier_state`.
- **The customer sees nothing.** The request falls through to the next model and
  the answer is rebuilt from a whitelist (`sanitizeAnswer`), so no provider
  name, model id, upstream id, fingerprint or provider extra reaches a caller.
  With every model gone the caller gets one product sentence and the detail goes
  to the log.
- **Every row says what it can do.** Each provider in
  `GET /api/free-tier/status` carries `health` (healthy, retired, unconfigured,
  unreachable or unchecked), the time it was last checked, and the latency of
  that check, plus a count per state. A provider with no key reads as
  unconfigured instead of reading as if it were in the chain.
- **Latency is stored on the probe** (`latency_ms` in `free_tier_probe`), so the
  number that decides the order of the chain survives a restart.
- **The history is readable** at `GET /api/free-tier/status`, which names
  providers, models, last probe time and the recent probe rows. That path sits
  behind the app's access key: an anonymous request or a wrong token gets 401,
  and the route is not reachable under `/v1`, where customers are.
  `scripts/free-tier-status-auth-proof.ts` runs those three requests.

Measured with real keys on the merged chain (2026-12-06, 02:15 EET), with the
first provider's model removed mid-run:

| Step                                  | Result                                                                                                                                 |
| ------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| Answer before the removal             | 200, served by groq, 194 ms                                                                                                            |
| Scheduled probe of the whole chain    | 724 ms                                                                                                                                 |
| Provider after the removal            | groq retired until the next day, history row `groq 404 retired`                                                                        |
| Answer after the removal              | 200, served by gemini, 512 ms                                                                                                          |
| Health after the removal              | groq retired 1 ms, gemini healthy 491 ms, pollinations healthy 232 ms, ollama unreachable 1 ms, openrouter and cloudflare unconfigured |
| Provider or model name in that answer | none                                                                                                                                   |

## Measured 2026-12-07: a Groq 429 is a per-minute account budget, not a per-request ceiling

Two refusals from the same free Groq key, on the running server, inside the same minute:

| Provider error                          | Result              |
| --------------------------------------- | ------------------- |
| `Limit 8000, Used 6001, Requested 6257` | refused, retry 32 s |
| `Limit 8000, Used 5643, Requested 6555` | refused, retry 31 s |

Both requests were under 8,000 tokens on their own, 6,257 and 6,555. Each was refused because the key had already spent 6,001 and 5,643 tokens in that minute on the turns before it. The limit is tokens per minute for the whole account, so the second of two turns sent back to back is refused while the first was answered.

The two rules are different and are easy to confuse:

- Mute's own ceiling, `freeTierPromptTokens('groq')`, is 6,500 prompt tokens for one request. The fit trims a conversation to stay under that request's share.
- The provider's tokens per minute is a budget for the whole account. A request that fits its own ceiling can still be refused because of what ran in the previous minute. On a free key, space turns about a minute apart, and read a 429 with a retry delay as a normal state, not as a defect in the request.

## Measured 2026-12-14: Groq's own free tier, read in the console and called live

Read on 2026-12-14 between 15:45 and 15:52 EET, on the account the chain already uses
(`mute-groq-2026-12-09`, organization "the special", Free plan, $0, no card, no billing).
This section corrects the 30 RPM / 1,000 RPD figures recorded on 2026-12-07.

Limits from `console.groq.com/settings/limits` (organization limits; the project has no
override and inherits them). Every model carries its own daily pool; they are not shared.

| Model                                        | Requests/min | Requests/day | Tokens/min | Tokens/day |
| -------------------------------------------- | ------------ | ------------ | ---------- | ---------- |
| openai/gpt-oss-120b                          | 10           | 100          | 8K         | 200K       |
| openai/gpt-oss-20b                           | 10           | 100          | 8K         | 200K       |
| qwen/qwen3.8-27b                             | 10           | 100          | 8K         | 200K       |
| openai/gpt-oss-safeguard-20b                 | 3            | 100          | 2K         | 200K       |
| allam-2-7b                                   | 10           | 100          | 6K         | 500K       |
| meta-llama/llama-prompt-guard-2-22m and -86m | 10           | 100          | 15K        | 500K       |

Speech to text (`whisper-large-v3`, `-turbo`): 10 requests/min, 100/day, 1.8K audio-seconds/hour,
7.2K/day. Text to speech (`orpheus-arabic-saudi`, `orpheus-v1-english`): 10 requests/min,
100/day, 1.2K tokens/min, 3.6K/day. Eleven models are enabled on the project; there are no
Llama chat models left, so `gpt-oss-120b`, `gpt-oss-20b`, `qwen3.8-27b` and
`gpt-oss-safeguard-20b` are the chat options.

The budget is the account, not the key: Groq's rate-limit page says "Rate limits apply at the
organization level, not individual users", and the console says the same. A second key on this
account adds nothing, which matters because the vault holds this one secret under two names.

Calls, one key, clean process, `openai/gpt-oss-120b` unless noted:

| Call                         | Result                          | Time                                                               | Tokens                            |
| ---------------------------- | ------------------------------- | ------------------------------------------------------------------ | --------------------------------- |
| `GET /models`                | 200                             | 0.07 s                                                             | n/a                               |
| gpt-oss-20b, one sentence    | 200                             | 0.259 s                                                            | 149 (62 completion, 44 reasoning) |
| gpt-oss-120b, one sentence   | 200                             | 0.470 s                                                            | 192                               |
| five in sequence, 7 s apart  | 5/5 200                         | 0.413 / 0.462 / 0.584 / 0.464 / 0.459 s, median 0.461, worst 0.584 | 188 each                          |
| streaming, 800 max tokens    | 200, 376 chunks, clean `[DONE]` | 1.05 s total, first chunk ~0.4 s                                   | 383 completion, 1,792 characters  |
| 12,516-character prompt      | 200                             | 0.35 s                                                             | 2,500 prompt, 69 completion       |
| immediate follow-up after it | 200, no 429                     | 0.32 s                                                             | 114                               |

Four facts the adapter has to respect, all measured above:

1. **100 requests a day is the wall, not 10 a minute.** One call a turn is 100 turns a day on
   this provider too, the same arithmetic the keyless host imposes, and a bookkeeping call
   spends a turn the same way.
2. **8K tokens a minute is the second wall.** The trimmed turn measured 2,500 prompt tokens, so
   about three turns a minute fit; two turns and their bookkeeping can cross it.
3. **Reasoning tokens bill against `max_tokens`.** A one-sentence answer spent 63-84 reasoning
   tokens, so a `max_tokens` set to the visible-answer size truncates with `finish_reason:
length`. Budget for reasoning and strip it.
4. **Cloudflare rejects non-browser user agents.** A plain Python `urllib` call answered HTTP
   403 `error code: 1010` until a normal `User-Agent` was set; curl and Node/undici need nothing.

Rate-limit headers arrive on every response (`x-ratelimit-limit-requests`, `-remaining-requests`,
`-reset-requests`, and the token equivalents; `retry-after` only with a 429). The request counter
behaves as a rolling 24-hour window: its reset slid about 14m24s per call, i.e. 100 calls a day.
