---
title: 'Design: live voice calls'
description: Design only. Options, prices, laws and gates for a provider-agnostic live voice-call tool.
sidebar:
  order: 90
---

Status: **design only**, apart from one call path in [`src/server/voice-call.ts`](https://github.com/Ansygroup/mute/blob/main/src/server/voice-call.ts) that only reaches the loopback test line. A call plan always opens with the fixed AI disclosure line. A call is dialled only after the owner approves that exact plan, the outbound call policy in `src/server/calls.ts` allows the number, and the approval has not been used before; each approval places one call. The tool hangs up at the plan's time limit or when the call is stopped, and records one `voice_call` row in Usage with its duration, estimate and reported cost. No telephony account, model download or spending is part of this change. The server builds this path at startup only when `MUTE_VOICE_CALLS=on` is set; it is off by default, and even then the only line it builds is the loopback test line. An approved `NOD_voice_call` runs from its approval row: the row must match the exact plan, the honesty gate checks the plan against the owner's request before dialling, and the row is claimed once in Postgres, so the same approval never places a second call. Each call writes its `voice_call` usage through the usage ledger. Stopping the turn that placed a call hangs it up while that turn runs; the call can outlast its turn, so the owner's Stop button also hangs up every live call. A stopped call ends as cancelled, frees the live call lane and is logged once. Stopping some other turn leaves the call up. The agent has no call tool yet; that comes in a later change.
Scope: give the agent a live, two-way, real-time phone conversation, where it hears, understands and answers by voice during the call. Playing a recorded message is out of scope.

**Sourcing convention.** Every fact links to its source. All links were read on **2026-12-01** with public web search and page reads (public text only, no accounts). When a figure comes from a third-party page rather than the vendor, the doc says so and gives the date that page states it was checked. Anything that could not be confirmed is marked **not verified** with the reason, and is listed again in section 10.

---

## 1. Goal and interface sketch

### 1.1 Goal

- **Live conversation.** Media is full-duplex audio over the provider's media WebSocket. The agent can be interrupted (barge-in). The target is **under about 1 s** from the caller going quiet to the agent's first audio (section 2.4).
- **Swappable provider.** Telephony (Twilio / Telnyx / SignalWire / SIP), STT, LLM, TTS, or a speech-to-speech model are each chosen behind an interface. Changing a vendor must never touch the tool or the gates.
- **Gated.** Every call passes the money, honesty and privacy gates (section 7) before any audio leaves the system.
- **Optional module.** Voice stays an optional, lightweight module outside the agent core, and is off by default.

### 1.2 TypeScript interface sketch (stub; to be written separately)

```ts
// voice/types.ts (sketch, not final)

export type CallId = string;
export type E164 = `+${string}`;

export interface AudioFormat {
  encoding: 'mulaw' | 'alaw' | 'pcm16'; // Twilio sends audio/x-mulaw 8 kHz
  sampleRateHz: 8000 | 16000 | 24000;
  channels: 1;
}

export interface StartCallRequest {
  to: E164;
  from: E164; // owner-provided caller ID (section 8)
  purpose: string; // shown on the approval card
  locale: string; // e.g. 'ar-EG', 'en-US'; drives STT/TTS choice + law checks
  maxDurationSec: number; // hard cap enforced by the tool, not the provider
  approvalId: string; // id issued by the money gate; provider refuses without it
  record: false | { consentScript: string }; // recording is off unless explicitly approved
}

export type CallEvent =
  | { type: 'ringing'; callId: CallId }
  | { type: 'answered'; callId: CallId; format: AudioFormat }
  | { type: 'audio'; callId: CallId; chunk: Uint8Array; tsMs: number } // caller audio
  | { type: 'speechStarted'; callId: CallId; tsMs: number } // VAD: barge-in trigger
  | { type: 'speechEnded'; callId: CallId; tsMs: number }
  | { type: 'dtmf'; callId: CallId; digit: string }
  | { type: 'mark'; callId: CallId; name: string } // playback reached a mark
  | { type: 'hangup'; callId: CallId; by: 'caller' | 'agent' | 'provider'; reason?: string }
  | { type: 'error'; callId: CallId; code: string; message: string };

/** Telephony transport: places/ends calls and moves raw audio. Knows nothing about AI. */
export interface VoiceCallProvider {
  readonly id: string; // 'twilio' | 'telnyx' | 'signalwire' | 'sip' ...
  startCall(req: StartCallRequest): Promise<CallId>;
  hangup(callId: CallId, reason?: string): Promise<void>;
  sendAudio(callId: CallId, chunk: Uint8Array): void; // agent -> caller
  mark(callId: CallId, name: string): void; // track what was actually played
  clearPlayback(callId: CallId): void; // barge-in: flush queued agent audio
  onEvent(handler: (e: CallEvent) => void): () => void; // returns unsubscribe
}

/** Conversation engine: cascaded STT+LLM+TTS or a speech-to-speech model. */
export interface ConversationEngine {
  readonly kind: 'cascade' | 'speech-to-speech';
  attach(
    callId: CallId,
    io: {
      onCallerAudio: (cb: (chunk: Uint8Array) => void) => void;
      playAgentAudio: (chunk: Uint8Array) => void;
      interrupt: () => void; // maps to provider.clearPlayback
    },
    opts: { systemPrompt: string; openingLine: string; locale: string },
  ): Promise<void>;
  detach(callId: CallId): Promise<void>;
  /** Every agent utterance passes through here as text before TTS (cascade only). */
  onAgentText?(cb: (text: string) => Promise<'speak' | 'block'>): void;
}

/** The tool the agent calls. Wraps provider + engine + gates. */
export interface VoiceCallTool {
  name: 'voice_call';
  plan(input: { to: E164; goal: string; locale: string; maxMinutes: number }): Promise<{
    estimatedCostUsd: { low: number; high: number }; // from configured price table
    openingLine: string; // fixed disclosure (section 7.2)
    lawNotes: string[]; // destination checks (section 7.4)
  }>;
  call(input: { planId: string; approvalId: string }): Promise<{
    callId: CallId;
    outcome: 'completed' | 'no-answer' | 'busy' | 'failed' | 'stopped-by-gate';
    transcript: { speaker: 'agent' | 'callee'; text: string; tsMs: number }[];
    durationSec: number;
    costUsd?: number; // actual, when the provider reports it
  }>;
}
```

Design notes:

- `VoiceCallProvider` is transport only, so Twilio, Telnyx and SignalWire map onto it almost 1:1. All three expose `media` / `mark` / `clear` over a bidirectional WebSocket (section 2.3).
- `ConversationEngine` is where architecture A or B plugs in. Swapping the vendor means changing config, not tool code.
- `onAgentText` is the honesty/privacy checkpoint. In a cascade every sentence is text before it is spoken, so it can be checked. In speech-to-speech the model emits audio directly, so the gate can only check the model's text transcript stream, and only after or alongside playback. This is a major reason for the recommendation in section 6.

---

## 2. Architecture options

### 2.1 Option A: speech-to-speech (one model hears and speaks)

| Model / service                               | What it is                              | Latency claim                                                                                                                                                                                  | Cost model                                                                                                                                                                                                | Notes                                                                                                                                                                                                                                                                                                                                                                |
| --------------------------------------------- | --------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| OpenAI Realtime (`gpt-realtime-2.1`, `-mini`) | Hosted audio-in/audio-out model         | Not stated on the pricing page. A third party claims S2S "under 300ms" ([forasoft LiveKit guide](https://www.forasoft.com/blog/article/livekit-ai-agent-development)), not verified first-hand | Per token: 2.1 audio $32 in / $64 out per 1M; mini $10 / $20 ([OpenAI pricing](https://developers.openai.com/api/docs/pricing?latest-pricing-expanded=true&latest-pricing=ultrafast&context-length=long)) | 1 token per 100 ms of user audio and 1 per 50 ms of assistant audio, quoted from OpenAI's cost guide by [jinn docs](https://github.com/hristo2612/jinn/blob/HEAD/docs/realtime-providers.md) and [zian.ai](https://zian.ai/voice-ai-cost-per-minute-realtime-vs-pipeline/). The whole conversation is re-billed every turn, so later turns cost more (same sources). |
| kyutai-labs/moshi                             | Open-weights full-duplex S2S            | Theoretical 160 ms, practical ~200 ms on an L4 GPU ([repo](https://github.com/kyutai-labs/moshi))                                                                                              | Free code and weights; you pay for the GPU                                                                                                                                                                | PyTorch needs a 24 GB GPU (no quantization) per README. 7B parameters. Arabic not verified.                                                                                                                                                                                                                                                                          |
| fixie-ai/ultravox                             | Open-weights audio-in, **text-out** LLM | Not verified                                                                                                                                                                                   | Free weights; also a managed "Ultravox Realtime" API                                                                                                                                                      | Needs a separate TTS for the spoken reply, so it is a hybrid of A and B ([repo](https://github.com/fixie-ai/ultravox)). Arabic supported since v0.4 per its release notes on the repo.                                                                                                                                                                               |

What A achieves: the fewest hops and natural prosody. Turn-taking and barge-in are partly handled by the model.

What it costs you:

- one-vendor lock-in per session;
- token billing that grows with call length;
- no clean pre-speech text checkpoint for the gates.

### 2.2 Option B: streaming STT, then LLM, then TTS (cascade)

Pipeline: caller audio → VAD → streaming STT (partials) → LLM (streamed tokens) → sentence chunker → **gate check** → streaming TTS → provider `media`.

What B achieves:

- every stage is swappable;
- the cheapest per-stage pricing;
- the best Arabic-dialect control (STT language codes such as `ar-EG` / `ar-SA` / `ar-AE`, section 4);
- text the gates can check before it is spoken.

What it costs you: you have to engineer latency, because each stage must stream and overlap (section 2.4).

Frameworks that implement B (and also wrap A) are listed in section 5: pipecat, LiveKit Agents, vocode.

### 2.3 Streaming audio over the provider media stream

| Provider               | Audio format                                                                                                                                                                                                         | Agent to caller                                                               | Barge-in primitive                                                                              | Source                                                                                                                                                                                                                        |
| ---------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Twilio Media Streams   | `audio/x-mulaw`, always 8000 Hz, base64 in JSON                                                                                                                                                                      | Bidirectional only with `<Connect><Stream>`; `<Start><Stream>` is listen-only | Send `clear`: Twilio empties its buffer and returns pending `mark`s                             | [Twilio WebSocket messages](https://www.twilio.com/docs/voice/media-streams/websocket-messages), [error 31924](https://www.twilio.com/docs/api/errors/31924)                                                                  |
| Telnyx Media Streaming | Base64 RTP payload. Inbound PCMU/PCMA 8 kHz or L16 16 kHz per a third-party table ([voice-agent-next docs](https://github.com/kadirnar/voice-agent-next/blob/HEAD/docs/transports/telephony.md), checked 2026-09-24) | Set `stream_bidirectional_mode: rtp`; chunks of 20 ms to 30 s                 | `clear` "immediately stop[s] the media playing… and clear[s] the media queue"; `mark` supported | [Telnyx media streaming guide](https://developers.telnyx.com/docs/voice/programmable-voice/media-streaming), [Telnyx WebSocket spec](https://developers.telnyx.com/api-reference/websockets/stream-call-media-over-websocket) |
| SignalWire             | Twilio-compatible (`event: clear`, μ-law 8 kHz) per a third-party bridge, which says "confirm the stream protocol on your account"                                                                                   | Yes                                                                           | `clear`                                                                                         | dvaarikai/setu README (third-party; link not re-verified). SignalWire's own docs: **not verified** (not fetched)                                                                                                              |

Notes:

- Twilio frame order and timing: a 20 ms μ-law frame is 160 bytes ([dev.to tunnel guide](https://dev.to/instatunnel/voice-ai-agents-on-localhost-twilio-media-streams-and-openai-realtime-over-a-tunnel-427)). That guide also notes the stream URL must be `wss://` on port 443 and must validate `X-Twilio-Signature`.
- Telnyx does not guarantee frame order. Use `sequence_number` to reorder. It auto-reconnects to the same `stream_url` by default ([Telnyx WebSocket spec](https://developers.telnyx.com/api-reference/websockets/stream-call-media-over-websocket)).

### 2.4 Barge-in and the latency budget

**Barge-in design** (works with every provider in 2.3):

1. Run a local VAD on caller audio. Silero VAD ships with pipecat and faster-whisper (section 5).
2. On `speechStarted` while the agent is speaking:
   - call `provider.clearPlayback()` (Twilio and Telnyx `clear`);
   - cancel the in-flight TTS request and the LLM stream;
   - use the `mark` events to know exactly how much of the reply was actually heard, and record only that part in the conversation history.
3. Short noises (e.g. under ~200 ms) must not trigger an interrupt. This threshold is a design parameter to be tuned, not a sourced number.

**Latency target: under about 1 s to first audio.** What the sources say:

| Source                                                                                                                                                                                 | Claim                                                                                                                                                                               |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [ai-eng handbook](https://ai-eng.handbook.academy/curriculum/agent-engineering/voice-agents/)                                                                                          | Stage p50s: end-of-turn 200–300 ms, final ASR 50–150, LLM TTFT 200–400, TTS first chunk 100–200, network 30–80. **Total ~600–850 ms p50, ~1,450 ms p95**                            |
| [marktechpost benchmark (2026-08-30)](https://www.marktechpost.com/2026/08/30/lowest-latency-inference-apis-for-voice-and-realtime-agents-a-time-to-first-token-ttft-first-benchmark/) | The pipecat co-creator advises an **800 ms median** voice-to-voice target, 1,500 ms acceptable for a proof of concept. LiveKit's overview puts the practical target at 700 ms–1.2 s |
| [forasoft LiveKit guide](https://www.forasoft.com/blog/article/livekit-ai-agent-development)                                                                                           | Tuned cascades land at 500–800 ms time-to-first-audio. **Phone calls add 100–300 ms for the SIP trunk**                                                                             |
| [netguru](https://www.netguru.com/blog/voice-ai-low-latency-techniques)                                                                                                                | Cites a research pipeline at 0.94 s average end-to-end                                                                                                                              |

Conclusion: under 1 s is achievable for a **cascade over PSTN** only if every stage streams. The LLM's time to first token is the largest variable. All of the above are third-party measurements; this design has measured nothing yet. A self-hosted stack without a GPU will not meet this budget (section 5).

### 2.5 Free tier vs per-minute, by component

| Component                                       | Free part                                                                                                                                | Paid per minute / unit                                                     |
| ----------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------- |
| Phone line (PSTN/SIP)                           | **Never free.** Only trial credit exists (section 3)                                                                                     | Always per minute + number rental                                          |
| Media stream                                    | —                                                                                                                                        | Twilio $0.0044/min; Telnyx $0.0035/min; SignalWire $0.0030/min (section 3) |
| Orchestration (pipecat, LiveKit Agents, vocode) | Free open-source code (section 5)                                                                                                        | Your hosting                                                               |
| STT                                             | Deepgram $200 credit; Azure 5 h/month; Google 60 min/month (section 4)                                                                   | After credit/tier                                                          |
| TTS                                             | Cartesia 20K credits/month; ElevenLabs 10K credits/month (both non-commercial); Azure 0.5M chars; Google 1M Chirp 3 HD chars (section 4) | After tier                                                                 |
| LLM                                             | —                                                                                                                                        | Per token. **Not costed in this doc** (model not chosen)                   |
| S2S model (OpenAI Realtime)                     | —                                                                                                                                        | Per audio token (2.1)                                                      |
| Self-hosted models                              | Free weights                                                                                                                             | GPU rental/ownership                                                       |

---

## 3. Telephony providers

> **The phone line is never free.** Reaching a real phone number means PSTN termination through a carrier, billed per minute, plus monthly number rental. Free trials are credit with restrictions. Only the _software_ (Asterisk, FreeSWITCH, jambonz OSS, pipecat, etc.) can be free.

### 3.1 United States (USD)

|                                                     | Twilio                                                                                                                                                               | Telnyx                                                                                                                                         | SignalWire                                                                                                                                                                                |
| --------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Outbound, local                                     | $0.0140/min                                                                                                                                                          | $0.002 Voice API + from $0.005 SIP outbound ≈ **$0.007**                                                                                       | $0.0080/min                                                                                                                                                                               |
| Inbound, local                                      | $0.0085/min                                                                                                                                                          | $0.002 + from $0.0032 ≈ **$0.0052**                                                                                                            | $0.0066/min                                                                                                                                                                               |
| Toll-free in / out                                  | $0.0220 / $0.0140                                                                                                                                                    | not verified                                                                                                                                   | $0.0147 / $0.0069                                                                                                                                                                         |
| Local number / month                                | $1.15 (toll-free $2.15)                                                                                                                                              | $1.00                                                                                                                                          | $0.50 (toll-free $0.80)                                                                                                                                                                   |
| Media stream                                        | **$0.0044/min** (Media Streams)                                                                                                                                      | **$0.0035/min**                                                                                                                                | **$0.0030/min** (Audio Stream/Tap)                                                                                                                                                        |
| Recording                                           | $0.0025/min                                                                                                                                                          | $0.002/min                                                                                                                                     | $0.002/min                                                                                                                                                                                |
| Bundled AI relay (text in/out, vendor does STT/TTS) | ConversationRelay $0.07/min                                                                                                                                          | Conversation Relay $0.05/min; Voice AI engine $0.05/min + LLM                                                                                  | AI Agent $0.16/min                                                                                                                                                                        |
| Trial                                               | $15 credit ("to buy a phone number, test Voice features")                                                                                                            | not verified                                                                                                                                   | No card; 1 number; up to 10 verified caller IDs; calls only to purchased/verified numbers; no international; no outbound SIP. A ≥$5 top-up lifts limits (third-party, checked 2026-09-30) |
| Source                                              | [Twilio US voice pricing](https://www.twilio.com/en-us/voice/pricing/us?department=customer+success) (page: "Pricing current as of October 2026"; fetched 04:31 UTC) | [Telnyx voice pricing](https://telnyx.com/pricing/voice-api), [voice AI pricing](https://telnyx.com/pricing/voice-ai-agents) (search snippets) | [SignalWire pricing](https://signalwire.com/pricing?x-craft-preview=%29) (search snippet); trial terms from anchorterminal.com (not re-fetched)                                           |

### 3.2 Egypt, Saudi Arabia, UAE (outbound to these countries, USD/min)

| Destination  | Twilio Programmable Voice                                                                                                                                                                                                                                | Twilio Elastic SIP trunk                                                                              | Local numbers via Twilio                                                                                                                                                                                                                                      |
| ------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Egypt        | Rates did not render on [the Egypt voice page](https://www.twilio.com/en-us/voice/pricing/eg) (values blank in fetched text). A Twilio-powered reseller lists landline $0.2056 / mobile $0.2090 ([close.com](https://close.com/telephony-pricing/egypt)) | $0.2016 landline, $0.2050 mobile ([SIP EG](https://www.twilio.com/en-us/sip-trunking/pricing/eg))     | "we don't have voice enabled numbers in this locale" (same page)                                                                                                                                                                                              |
| Saudi Arabia | Not rendered on [the SA voice page](https://www.twilio.com/en-us/voice/pricing/sa). A third party cites $0.1738 local termination, review date 2026-07-25 ([voice.oss.codes](https://voice.oss.codes/countries/saudi-arabia/))                           | $0.1698 landline, **$0.3082 mobile** ([SIP SA](https://www.twilio.com/en-us/sip-trunking/pricing/sa)) | No voice-enabled numbers (same page); only `+966 800` toll-free from international providers ([meni.ge](https://meni.ge/en/docs/sip-trunks-saudi-arabia), 2026-09-09)                                                                                         |
| UAE          | **$0.3635 local, $0.2995 mobile** ([AE voice page](https://www.twilio.com/en-us/voice/pricing/ae), search snippet)                                                                                                                                       | $0.3595 landline, $0.2955 mobile ([SIP AE](https://www.twilio.com/en-us/sip-trunking/pricing/ae))     | No voice-enabled numbers. UAE geographic numbers are inbound-only and outbound from them is "strictly prohibited", per Twilio's UAE guidelines as quoted by [stratgik](https://stratgik.com/blogs/ai-voice-agents-in-the-uae-tdra-rules-arabic-and-cost-2026) |

Telnyx and SignalWire per-country rates for EG/SA/AE: **not verified**. Telnyx publishes machine-readable rates at `GET /v2/public/pricing`, but it was not called (no account, no API use).

Implication: calls _to_ Gulf and Egyptian mobiles cost roughly **15–40× the US rate** in carrier charges alone (for example $0.2995 vs $0.0140). Caller ID must be a non-local number the owner already controls (section 8).

### 3.3 Free / trial option

- **Twilio trial:** $15 credit (US pricing page above). Trial restrictions were not read on a Twilio page (**not verified**).
- **SignalWire trial:** no card; limits as in 3.1. It is good enough to test the media stream and barge-in against the owner's _own verified_ phone, which is the recommended first test, with no money gate needed beyond trial credit.
- **Self-hosted Asterisk / FreeSWITCH:** free software, but it still needs a paid SIP trunk to reach the PSTN.

---

## 4. STT and TTS options with a free tier

### 4.1 Speech-to-text (streaming)

| Vendor / model                                  | Streaming price                                                                            | Free tier                           | Latency claim                                                                                                                                                                    | Arabic                                                                                                                                                                                                                                                                                                      | Source                                                                                                                                                                                                                                                                                                                                                        |
| ----------------------------------------------- | ------------------------------------------------------------------------------------------ | ----------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Deepgram Nova-3                                 | $0.0077/min monolingual, $0.0092 multilingual (PAYG list; promotions ended early Nov 2026) | **$200 credit, no card, no expiry** | "under 300ms" is attributed to Deepgram's docs by [netguru](https://www.netguru.com/blog/voice-ai-low-latency-techniques); Deepgram's page itself not fetched → **not verified** | **Yes**: Nova-3 Arabic monolingual with `ar-AE`, `ar-SA`, `ar-EG`, `ar-QA`, `ar-KW` and 11 more codes ([changelog 2026-01-27](https://developers.deepgram.com/changelog/2026/1/27)). Improved Arabic streaming model shipped 2026-11-12 ([changelog](https://developers.deepgram.com/changelog/2026/11/12)) | Prices: [cartesia.ai summary of Deepgram's page](https://www.cartesia.ai/learn/deepgram-pricing) (read Nov 2026; note that page belongs to a competitor). Other third parties checked 20–21 Nov list a $0.0048 promo ([builtthisweek](https://www.builtthisweek.com/stacks/voice-ai-apis)). The exact current rate is **not verified** on Deepgram's own page |
| Azure AI Speech                                 | Real-time $1.00/audio hour (≈ $0.0167/min)                                                 | **5 audio hours/month (F0)**        | No published figure ([seminal.ai](https://seminal.ai/reference/categories/speech-voice-and-music-models/))                                                                       | Arabic locales: **not verified** in fetched text                                                                                                                                                                                                                                                            | [Azure pricing](https://azure.microsoft.com/en-us/pricing/details/speech/)                                                                                                                                                                                                                                                                                    |
| Google Cloud STT                                | $0.024/min after free (V1, no data logging); $0.016 with logging (third-party)             | **60 min/month** (V1)               | Not verified                                                                                                                                                                     | Not verified                                                                                                                                                                                                                                                                                                | [Google STT pricing](https://cloud.google.com/speech-to-text/priv/pricing); [dev.to quota summary](https://dev.to/unicodefawn/free-speech-to-text-and-text-to-speech-api-quotas-oct-2026-with-the-catches-17hg) (2026-10-12)                                                                                                                                  |
| OpenAI `gpt-4o-transcribe` / `-mini-transcribe` | $0.006 / $0.003 per min                                                                    | None found                          | Not verified                                                                                                                                                                     | Not verified                                                                                                                                                                                                                                                                                                | [zian.ai](https://zian.ai/voice-ai-cost-per-minute-realtime-vs-pipeline/) (read 2026-09-10). A third party reports shutdown on **2027-02-26** ([leanopstech](https://leanopstech.com/blog/voice-ai-api-cost-per-minute/)); OpenAI changelog not fetched                                                                                                       |
| Telnyx STT                                      | $0.015/min                                                                                 | —                                   | —                                                                                                                                                                                | Not verified                                                                                                                                                                                                                                                                                                | [Telnyx voice pricing](https://telnyx.com/pricing/voice-api) (snippet)                                                                                                                                                                                                                                                                                        |
| faster-whisper (self-hosted)                    | Free (MIT)                                                                                 | —                                   | Batch numbers only, see 5.2                                                                                                                                                      | Whisper is multilingual; dialect quality not verified                                                                                                                                                                                                                                                       | [repo](https://github.com/SYSTRAN/faster-whisper)                                                                                                                                                                                                                                                                                                             |

### 4.2 Text-to-speech (streaming)

| Vendor / model                   | Price                                                                                                               | Free tier                                                                            | Latency claim (vendor, model-only)                                                           | Arabic                                                                                              | Source                                                                                                                                                                                            |
| -------------------------------- | ------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Cartesia Sonic-3.6               | Credits: 1 credit/char, ~750–800 credits per audio minute. Pro $5/mo = 100K; Startup $49 = 1.25M; Scale $299 = 8M   | **20K credits/month (~27 min), no commercial licence**; commercial use starts at Pro | "under 90 ms" first audio. Third-party real-world TTFA 100–190 ms                            | **Yes** (44 languages incl. Arabic)                                                                 | [cozzo.io](https://cozzo.io/tools/cartesia) (verified 2026-11-30), [fruitpunch](https://fruitpunch.ai/review/cartesia), [thereisaitoolforthat](https://thereisaitoolforthat.com/cartesia-review/) |
| ElevenLabs Flash v2.5 / v4 Turbo | API $0.04 per 1K chars (v4 / v3 / Multilingual v2: $0.08)                                                           | **10K credits/month, no commercial licence**; Starter $6                             | Flash v2.5 ~75 ms, v4 Turbo ~100 ms median, both "excluding application and network latency" | 74 languages listed on plans. Arabic in Flash v2.5's 32 languages **not verified**                  | [oakgen.ai](https://oakgen.ai/blog/elevenlabs-pricing-limits-cost) (2026-10-25), [balazscsorba](https://balazscsorba.com/blog/elevenlabs)                                                         |
| Deepgram Aura-2                  | $0.030 per 1K chars (Aura-1 $0.015)                                                                                 | Shares the $200 credit                                                               | Not verified                                                                                 | Not verified                                                                                        | [cartesia.ai summary](https://www.cartesia.ai/learn/deepgram-pricing)                                                                                                                             |
| Azure Neural TTS                 | $15 per 1M chars (HD $22)                                                                                           | **0.5M chars/month (F0)**. F0 is limited to 20 synthesis transactions per 60 s       | No published TTFA                                                                            | Not verified in fetched text                                                                        | [Azure pricing](https://azure.microsoft.com/en-us/pricing/details/speech/), [keenverdict](https://keenverdict.com/review/microsoft-azure-ai-speech)                                               |
| Google Chirp 3 HD                | $30 per 1M chars                                                                                                    | **1M chars/month** (Standard/WaveNet: 4M free at $4/1M)                              | Not verified                                                                                 | Not verified                                                                                        | [developersdigest](https://www.developersdigest.tech/models/speech/google-cloud) (2026-10-18)                                                                                                     |
| OpenAI `gpt-4o-mini-tts`         | Token-billed ($0.60/1M text in, $12/1M audio out). `tts-1` ($15/1M chars) deprecated 2026-10-01, removed 2027-01-06 | None found                                                                           | Not verified                                                                                 | Not verified                                                                                        | [dev.to comparison](https://dev.to/vietautomation/elevenlabs-vs-openai-tts-vs-cartesia-2026-cost-math-specs-for-automated-faceless-video-1clf) (Oct 2026), [limithit](https://limithit.com/voice) |
| Twilio built-in `<Say>` TTS      | Basic voices **free**; Premium Standard / Neural / Generative $0.0008 / $0.0032 / $0.0130 per 100 chars             | Basic is free                                                                        | n/a                                                                                          | Not verified                                                                                        | [Twilio US pricing](https://www.twilio.com/en-us/voice/pricing/us?department=customer+success) (only usable outside a media stream)                                                               |
| Piper (self-hosted)              | Free; GPL-3.0 successor (section 5)                                                                                 | —                                                                                    | Not verified                                                                                 | Voices are licensed per voice; Arabic voice availability not verified                               | [OHF-Voice/piper1-gpl](https://github.com/OHF-Voice/piper1-gpl)                                                                                                                                   |
| XTTS-v2 via `coqui-tts`          | Free code (MPL-2.0); **weights non-commercial** (Coqui Public Model License)                                        | —                                                                                    | Streams "<200 ms" per the fork's README                                                      | XTTS-v2 covers 17 languages; Arabic included per the model card (not re-fetched → **not verified**) | [idiap/coqui-ai-TTS](https://github.com/idiap/coqui-ai-TTS)                                                                                                                                       |

Vendor latency figures are **model-only**. ElevenLabs and Cartesia both say the figures exclude network and application time ([balazscsorba](https://balazscsorba.com/blog/elevenlabs), [therundown](https://www.therundown.ai/tools/sonic-3-6)). Arabic _dialect_ quality (Gulf, Egyptian) for any TTS was not verified by listening; it must be tested with real calls to the owner's own phone before use.

---

## 5. Open-source evaluation

GitHub pages were fetched with `browser_open` (crawled 2026-12-01 04:30 UTC). Stars are as shown on those pages. "Last push" comes from the page when visible, otherwise from a named secondary source.

### 5.1 Orchestration and telephony software

| Repo                                                                                                                                             | Stars              | Licence                                                                                                          | Archived | Last activity                                                                                                                                                                                                          | What's free / hosting                                                                                                                                                  | Notes                                                                                                                                                                                                                                             |
| ------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------ | ---------------------------------------------------------------------------------------------------------------- | -------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [pipecat-ai/pipecat](https://github.com/pipecat-ai/pipecat)                                                                                      | 17,543             | BSD-2-Clause                                                                                                     | No       | Head commit `1e9aed1b`; push date not shown on the fetched page → **not verified**                                                                                                                                     | All code. CPU-only is fine for orchestration                                                                                                                           | Python 3.11–3.14. Phone examples for Twilio, Telnyx, Plivo, Exotel, Vonage; Twilio/Telnyx serializers; S2S services (OpenAI Realtime, Ultravox, Gemini Live); Silero VAD; Piper TTS. Would run as a **Python sidecar** next to a TypeScript agent |
| [livekit/agents](https://github.com/livekit/agents)                                                                                              | 15,416             | Apache-2.0 (turn-detector models under a separate "LiveKit Model License")                                       | No       | Pushed 2026-11-23 per [ecosyste.ms](https://awesome.ecosyste.ms/projects/github.com%2Flivekit%2Fagents); 1.8.13 released 2026-11-18 per [forasoft](https://www.forasoft.com/blog/article/livekit-ai-agent-development) | Code free; needs a LiveKit server (self-host or Cloud) and SIP for phones                                                                                              | JS/TS port (AgentsJS) exists. Semantic turn detection                                                                                                                                                                                             |
| [vocodedev/vocode-core](https://github.com/vocodedev/vocode-core)                                                                                | 3,808              | MIT                                                                                                              | No       | Last push 2024-11-15 per secondary sources (not shown on the page)                                                                                                                                                     | Code free                                                                                                                                                              | README asks for community maintainers. **Treat as stale**                                                                                                                                                                                         |
| jambonz (org [github.com/jambonz](https://github.com/jambonz); e.g. [jambonz-feature-server](https://github.com/jambonz/jambonz-feature-server)) | feature-server 104 | MIT (core OSS)                                                                                                   | No       | Created 2020-01-17. Push date **not verified**                                                                                                                                                                         | OSS 0.9.x is free. The **official self-hosted build now needs a paid licence** ($7/concurrent session/mo or $2,000/mo unlimited) per loopvoice.ai (checked 2026-11-06) | There is no single "main" repo; it is ~30 repos. v11 replaced FreeSWITCH with a Go media server per anchorterminal.com. Licence terms should be re-checked on jambonz.org before use                                                              |
| [asterisk/asterisk](https://github.com/asterisk/asterisk)                                                                                        | 3,729              | GitHub shows "NOASSERTION". LICENSE text is **GPLv2 with commercial/alternative licences from Sangoma (Digium)** | No       | Not verified                                                                                                                                                                                                           | Free software; needs a paid SIP trunk                                                                                                                                  | Confirms "GPLv2 + commercial"                                                                                                                                                                                                                     |
| [signalwire/freeswitch](https://github.com/signalwire/freeswitch)                                                                                | 5,339              | GitHub shows "NOASSERTION". Source headers and LICENSE: **MPL 1.1**, some parts under other licences             | No       | Stable 1.11.3 (2026-08-28) per Wikipedia                                                                                                                                                                               | Free software; needs a paid SIP trunk                                                                                                                                  | Confirms "MPL 1.1"                                                                                                                                                                                                                                |

### 5.2 Models

| Repo                                                                                            | Stars  | Licence                                                                                                                 | Archived          | Last activity                                                                                                    | GPU / quality / latency                                                                                                                                                                                                                             |
| ----------------------------------------------------------------------------------------------- | ------ | ----------------------------------------------------------------------------------------------------------------------- | ----------------- | ---------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [SYSTRAN/faster-whisper](https://github.com/SYSTRAN/faster-whisper)                             | 27,138 | MIT                                                                                                                     | No                | Latest tag v1.2.1 (2025-10-31); recent commits per hysenlabs                                                     | README: up to 4× faster than openai/whisper. 13 min of audio: large-v2 on GPU fp16 1m03s (RTX 3070 Ti, 4,525 MB); small on CPU int8 1m42s (i7-12700K). GPU needs CUDA 12 + cuDNN 9. These are **batch** numbers; streaming latency **not verified** |
| [rhasspy/piper](https://github.com/rhasspy/piper)                                               | 11,340 | MIT                                                                                                                     | **Yes**           | Archived **October 2025** (2025-10-06 per secondary sources)                                                     | README: development moved to OHF-Voice/piper1-gpl                                                                                                                                                                                                   |
| [OHF-Voice/piper1-gpl](https://github.com/OHF-Voice/piper1-gpl) (successor)                     | 6,485  | **GPL-3.0** (embeds espeak-ng)                                                                                          | No                | piper-tts 1.8.0 on 2026-09-04; pushed 2026-10-25 / last commit 2026-11-11 (secondary)                            | Runs on CPU. "Looking for maintainers". GPL-3.0 means it should run as a **separate process**, not be linked into an Apache-2.0 codebase                                                                                                            |
| [coqui-ai/TTS](https://github.com/coqui-ai/TTS)                                                 | 46,289 | MPL-2.0                                                                                                                 | No (not archived) | Last release v0.22.0 (2023-12-12); last code push 2024-08-16 per kveeky.com. The company shut down in early 2024 | **Stale**                                                                                                                                                                                                                                           |
| [idiap/coqui-ai-TTS](https://github.com/idiap/coqui-ai-TTS) (maintained fork, PyPI `coqui-tts`) | 2,356  | MPL-2.0                                                                                                                 | No                | 0.28.0 (2026-10-19)                                                                                              | XTTS-v2: 17 languages, streaming "<200 ms" (README). **Weights are non-commercial** (CPML). GPU recommended                                                                                                                                         |
| [kyutai-labs/moshi](https://github.com/kyutai-labs/moshi)                                       | 11,623 | GitHub shows Apache-2.0, but the repo has both LICENSE-APACHE and LICENSE-MIT (PyTorch code MIT); **weights CC-BY 4.0** | No                | Last commit ~82 days before 2026-11-28 (hysenlabs)                                                               | 7B parameters; ~200 ms practical on an L4; PyTorch needs a **24 GB GPU**. Arabic **not verified**                                                                                                                                                   |
| [fixie-ai/ultravox](https://github.com/fixie-ai/ultravox)                                       | 4,588  | MIT                                                                                                                     | No                | v0.7 (Dec 2025)                                                                                                  | Llama 3.3 70B default (8B variant), so it needs a GPU. Text out only, so it needs a TTS                                                                                                                                                             |

### 5.3 Bottom line on self-hosting

Self-hosted STT, LLM and TTS **need a GPU** to approach the 1 s budget. moshi needs 24 GB, an Ultravox 70B is far larger, and XTTS runs best on a GPU. Without a GPU you **accept higher latency**: faster-whisper's own CPU figure is 1m42s for 13 min of audio with the small model, which is batch work, not live turns. CPU-only Piper is the one realistic self-hosted piece, and only for TTS. Orchestration (pipecat, LiveKit Agents) runs fine on CPU. The phone line is never free either way.

---

## 6. Recommendation

### 6.1 Primary: a cascade in a lightweight TypeScript module

**Telnyx media streaming** (Twilio as a drop-in second adapter) → **Deepgram Nova-3** streaming STT → the agent's configured LLM (streamed) → **gate check per sentence** → **Cartesia Sonic** streaming TTS.

Why:

- **The gates can check speech before it is spoken.** Every agent sentence exists as text, so the honesty and privacy gates (section 7) can block it. With speech-to-speech they cannot do this reliably.
- **Swappable per stage**, matching the `VoiceCallProvider` / `ConversationEngine` split. Telnyx, Twilio and SignalWire all use the same `media` / `mark` / `clear` shape (section 2.3).
- **Arabic:** Deepgram documents Gulf and Egyptian dialect codes (`ar-AE`, `ar-SA`, `ar-EG`, …), and Cartesia lists Arabic.
- **Cost:** Telnyx has the cheapest verified US line + stream in this doc ($0.0105/min outbound incl. stream). Deepgram's $200 credit covers early testing.
- **Light:** the transport adapters and the pipeline are a few small TypeScript modules with no Python runtime. pipecat (BSD-2) is the **reference implementation** to copy patterns from. It is an optional sidecar only if the TS module falls short on latency.

### 6.2 Fallback: speech-to-speech

**OpenAI `gpt-realtime-2.1-mini`** over the same Telnyx/Twilio media stream.

Why:

- the fewest moving parts;
- built-in turn-taking;
- one vendor key.

Use it if the cascade cannot reach about 1 s.

Limits:

- The honesty and privacy gates can only check the model's **text transcript stream**, not the audio before it plays. So this fallback is allowed only for calls whose script the owner has pre-approved.
- Token billing grows with call length, because history is re-billed every turn ([zian.ai](https://zian.ai/voice-ai-cost-per-minute-realtime-vs-pipeline/)).
- Codec compatibility between 8 kHz μ-law and the Realtime API's accepted input formats is **not verified** (OpenAI docs not fetched). Plan for resampling.

### 6.3 Monthly cost estimate (ESTIMATE, built from the prices cited above, US outbound)

Assumptions (not sourced; design inputs):

- the agent speaks 50% of call time;
- about 800 TTS characters per spoken minute (from Cartesia's "~750–800 credits per minute" at 1 credit per character);
- STT runs for the whole call;
- **LLM tokens excluded** (model not chosen);
- taxes and carrier surcharges excluded.

| Line item                                              | Unit price (source section)                                                                                                                                                | 100 min/mo                          | 1,000 min/mo        |
| ------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------- | ------------------- |
| Telnyx line + media stream                             | $0.007 + $0.0035 per min (3.1)                                                                                                                                             | $1.05                               | $10.50              |
| Telnyx US number                                       | $1.00/mo (3.1)                                                                                                                                                             | $1.00                               | $1.00               |
| Deepgram Nova-3 streaming                              | $0.0077/min (4.1)                                                                                                                                                          | $0.77 (inside $200 credit at first) | $7.70               |
| Cartesia TTS plan (commercial)                         | Pro $5 = 100K credits; Startup $49 = 1.25M (4.2)                                                                                                                           | ~40K credits → $5                   | ~400K credits → $49 |
| **Primary total (Telnyx)**                             |                                                                                                                                                                            | **≈ $8 + LLM**                      | **≈ $68 + LLM**     |
| Same with Twilio ($0.0140 + $0.0044/min, $1.15 number) | (3.1)                                                                                                                                                                      | ≈ $9 + LLM                          | ≈ $76 + LLM         |
| **Fallback: Telnyx + `gpt-realtime-2.1-mini`**         | Line as above + model $0.02–$0.05 per conversation minute ([forasoft](https://www.forasoft.com/blog/article/openai-realtime-api-pricing), Nov 2026, assumes caching works) | ≈ $4–7                              | ≈ $32–62            |

Notes:

- Raw mini audio is $0.006/min caller + $0.024/min of assistant speech ([leanopstech](https://leanopstech.com/blog/voice-ai-api-cost-per-minute/)). An **uncached** flagship session "can hit $0.46/min" ([forasoft](https://www.forasoft.com/blog/article/openai-realtime-api-pricing)).
- At low volume the fallback can look cheaper because it has no TTS plan floor. The primary is still recommended because of the gate checkpoint (6.1).
- **Calls to Gulf and Egyptian mobiles dominate cost.** At Twilio's UAE mobile rate ($0.2995) + stream ($0.0044), 1,000 min ≈ **$304 in line charges alone**. Egypt mobile SIP is $0.2050/min (3.2).
- The money gate must price each call with the destination rate, not the US rate.

---

## 7. Hard rules (design requirements)

These rules are **enforced in code**, not in the prompt, and apply in every mode.

### 7.1 Money gate

- R-M1: Every **call**, **number purchase/rental**, **subscription or plan upgrade** (TTS plan, provider top-up) is a money action and needs **per-item owner approval**. The approval card shows: destination, purpose, max duration, estimated cost range from `plan()`, and the provider account.
- R-M2: `startCall` refuses without a valid single-use `approvalId`. An approval covers exactly one call, up to its `maxDurationSec`.
- R-M3: The tool enforces the duration cap and hangs up at the limit, whatever the model wants.
- R-M4: No auto-top-up, no auto-reload. (Deepgram's PAYG auto-reload is on by default per [cartesia.ai summary](https://www.cartesia.ai/learn/deepgram-pricing), so the owner must switch it off.) No number is bought by the agent.
- R-M5: After each call, log the actual cost when the provider reports it, next to the estimate.

### 7.2 Honesty gate

- R-H1: Every call opens with a **fixed disclosure line**, spoken before anything else and not editable by the model. Example template (proposed wording (the owner must approve it before use); Arabic and English versions):
  > "Hello, this is an AI assistant calling on behalf of {owner display name}. [This call is not recorded. | With your permission this call will be recorded/transcribed for {purpose}.]"
- R-H2: The agent **never claims to be human** and **never impersonates a real person**: no voice cloning of real people, no use of a real person's name as the speaker. If asked "are you a human / a bot?", it answers truthfully.
- R-H3: The call script (goal, allowed claims, opening line) is checked by the honesty gate **before approval**. In the cascade, each sentence is checked again before TTS (`onAgentText` → `block`).
- R-H4: The opt-out is honoured: if the callee asks to stop or not be called, the agent ends the call and records a do-not-call note.
- Basis:
  - EU AI Act Art. 50(1) requires that people are "informed that they are interacting with an AI system", and Art. 50(5) requires that this happens "at the latest at the time of the first interaction" ([AI Act Service Desk](https://ai-act-service-desk.ec.europa.eu/en/ai-act/article-50)). Applicable from 2 Aug 2026 ([artificialintelligenceact.eu](https://artificialintelligenceact.eu/article/50/)). The draft Commission guidelines name "spoken statements on initial interaction" and say agents should disclose whenever interaction with a person is likely ([Legal 500](https://www.legal500.com/intelligence/united-states/technology/article-50-eu-ai-act-what-the-european-commissions-draft-transparency-guidelines-mean-for-your-business)).
  - US TCPA disclosure and identification duties (7.4).

### 7.3 Privacy gate

- R-P1: No owner or project data is **spoken to a third party** unless that data item is approved for that call. The approved facts list travels with the approval. Anything else is blocked at `onAgentText`.
- R-P2: The callee's data (voice, transcript) is personal data. Default is **no recording and no stored audio**. The transcript is kept only as long as the task needs and is treated as recording-equivalent for consent purposes.
- R-P3: Audio and text go only to the configured providers. No third-party upload of call content beyond the STT/TTS/LLM vendors named in the approval.
- R-P4: Credentials are never in prompts, logs or transcripts.

### 7.4 Recording and AI-disclosure law by destination (summary)

**Not legal advice.** This is a design-level summary from the sources shown, read 2026-12-01. Laws change. The owner should get advice from a lawyer in the destination country before real outbound calling, and for any recording.

| Jurisdiction            | Recording consent                                                                                                                                                                                                                                                                                  | AI-voice / disclosure rules                                                                                                                                                                                                                                                                  | Design consequence                                                                                                                                   | Sources                                                                                                                                                                                                                                                                                                                                                        |
| ----------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **US (federal)**        | One-party: 18 U.S.C. § 2511(2)(d) allows recording when a party consents                                                                                                                                                                                                                           | FCC Declaratory Ruling **FCC 24-17** (adopted 2 Feb, released **8 Feb 2024**): the TCPA's "artificial or prerecorded voice" covers current AI voices. Calls need the called party's **prior express consent** (absent emergency/exemption), plus identification/disclosure and opt-out rules | No outbound AI call without documented prior consent of the callee. Identify the caller at the start                                                 | [FCC 24-17 text](http://docs.fcc.gov/public/attachments/FCC-24-17A1.txt), [FCC news release](https://docs.fcc.gov/public/attachments/DOC-400393A1.txt), [Wiley](https://www.wiley.law/alert-FCC-Extends-Regulatory-Reach-Over-AI-Announces-TCPA-Restrictions-Cover-AI-Generated-Voices-in-Outbound-Calls), [uscli](https://uscli.org/guides/recording-consent) |
| **US all-party states** | California (Penal Code §§ 632, 632.7) and others. Sources disagree on the count: 9 clear + 5 mixed ([uscli](https://uscli.org/guides/recording-consent)), ~11 ([legaldesire](https://legaldesire.com/one-party-consent-states/)), 13 ([damaruka](https://damaruka.com/guides/call-recording-laws)) | California applies its law to calls with Californians from other states (Kearney, 2006, per damaruka)                                                                                                                                                                                        | Treat every US call as all-party: announce any recording in the opening line                                                                         | as left                                                                                                                                                                                                                                                                                                                                                        |
| **EU**                  | GDPR: a lawful basis (Art. 6) and, at collection, the Art. 13 information (controller identity, purposes, legal basis, retention, rights)                                                                                                                                                          | AI Act Art. 50(1)/(5): disclose AI at first interaction                                                                                                                                                                                                                                      | Opening line = AI disclosure + short recording notice + link to a privacy notice                                                                     | [GDPR Art. 13 text (UK copy)](https://www.legislation.gov.uk/eur/2016/679/chapter/III/section/2?view=plain), [universaltelecom](https://universaltelecom.eu/en/blog/call-recording-gdpr-what-say-when/), [AI Act Art. 50](https://ai-act-service-desk.ec.europa.eu/en/ai-act/article-50)                                                                       |
| **UK**                  | Investigatory Powers Act 2016 s.3 bars interception without lawful authority. Business recording relies on the 2018 Interception by Businesses Regulations ("all reasonable efforts to inform") **plus UK GDPR**                                                                                   | No UK AI-disclosure statute found (**not verified**). Apply the honesty gate anyway                                                                                                                                                                                                          | Tell callers at the start, including about transcription by automated tools                                                                          | [recordinglaw UK](https://www.recordinglaw.com/united-kingdom/data-privacy/recording-phone-calls/), [numbergroup](https://www.numbergroup.com/can-uk-businesses-record-phone-calls)                                                                                                                                                                            |
| **Egypt**               | **All-party.** Constitution Art. 57 (calls inviolable); Penal Code Art. 309 bis: recording phone conversations without consent, up to 1 year in prison; 309 bis (a) covers using such recordings                                                                                                   | PDPL Law 151/2020 + Executive Regulations (Decree 816/2025): explicit consent, PDPC licence/permit, and a permit for transfers abroad                                                                                                                                                        | No recording/transcript retention without explicit consent; cross-border processing (US STT/TTS vendors) is a **PDPL transfer question for counsel** | [recordinglaw Egypt](https://www.recordinglaw.com/world-laws/world-recording-laws/egypt-recording-laws/), [interviewersignal](https://interviewersignal.com/blog/egypt-interview-recording-laws)                                                                                                                                                               |
| **Saudi Arabia**        | **All-party in practice.** Anti-Cyber Crime Law (2007) Art. 3: interception without authorisation and privacy invasion carry up to 1 year and/or SAR 500,000                                                                                                                                       | PDPL (Royal Decree M/19). A third party reports Deepfake Guidelines expecting explicit consent for cloned voices                                                                                                                                                                             | Explicit consent before recording; no cloned voices; data-transfer limits                                                                            | [Anti-Cyber Crime Law (official BOE)](https://laws.boe.gov.sa/boelaws/laws/lawdetails/25df73d6-0f49-4dc5-b010-a9a700f2ec1d/2), [softcery](https://softcery.com/lab/middle-east-voice-ai-regulations-founders-guide)                                                                                                                                            |
| **UAE**                 | **All-party, criminal.** Federal Decree-Law 34/2021 (cybercrime) Art. 44, fines from AED 150,000 per [noterai](https://www.noterai.net/guides/meeting-recording-laws-by-country); Penal Code Art. 378 per [softcery](https://softcery.com/lab/middle-east-voice-ai-regulations-founders-guide)     | PDPL Decree-Law 45/2021. Outbound **marketing** calls are a licensed activity under Cabinet Resolution 56/2024 with a Do-Not-Call register ([stratgik](https://stratgik.com/blogs/ai-voice-agents-in-the-uae-tdra-rules-arabic-and-cost-2026))                                               | No marketing calls. Explicit consent before any recording. Check DNC status for any business call                                                    | as left                                                                                                                                                                                                                                                                                                                                                        |

Gate logic derived from the table:

- (a) the AI disclosure is always on;
- (b) recording/transcript retention defaults to off and needs explicit spoken consent where all-party rules apply (all of EG/SA/AE and US all-party states). If consent is refused, the call continues without retention, or ends;
- (c) no outbound calls to US numbers without documented prior consent (TCPA);
- (d) no marketing calls to the UAE.

---

## 8. What the owner must provide

| Item                        | Detail                                                                                                                                                                                                                                 |
| --------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Provider account            | One telephony account (Telnyx or Twilio recommended; a SignalWire trial is fine for first tests) plus STT/TTS accounts (Deepgram, Cartesia) or one OpenAI account for the fallback. Opened by the owner; the agent creates no accounts |
| API keys                    | Entered by the owner **through the owner's own vault / secret store**, never pasted in chat, never in prompts, logs or the repo. Scoped keys where the vendor supports them                                                            |
| Phone number / caller ID    | A number the owner rents (a money action, approved separately) or an existing number the owner verifies as caller ID. Twilio has no voice-enabled numbers in EG/SA/AE (section 3.2), so Gulf/Egypt calls use a non-local caller ID     |
| Expected monthly cost range | The owner sets a monthly ceiling and a per-call ceiling. Section 6.3 gives the estimate basis: ~$8–9 (100 min) and ~$68–76 (1,000 min) for US calls plus LLM tokens; Gulf destinations are much higher                                 |
| Opening-line wording        | Owner-approved disclosure text in each language used (7.2)                                                                                                                                                                             |
| Callee consent records      | For US outbound, proof of prior express consent per TCPA (7.4)                                                                                                                                                                         |

---

## 9. Laya: candidate decision layer (NOT a dependency)

Status: **candidate only**. It would sit between transcript and action for:

- classification (call outcome, intent);
- scam/abuse detection on inbound speech;
- "act or go back to the owner" routing.

Evaluate it only **after the core call loop works**. It is not in the code and not a dependency.

Verified from [github.com/NandhaKishorM/laya](https://github.com/NandhaKishorM/laya) (fetched 2026-12-01 04:30 UTC):

| Claim (from the parent brief)           | What the page shows                                                                                                                                                                                      | Match?                                                                      |
| --------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------- |
| Apache-2.0                              | Apache-2.0                                                                                                                                                                                               | **Yes**                                                                     |
| Runs locally                            | README: runs "on your own machine". Default (since 0.5.0) is a frozen 0.8B reader + engine; the English encoder takes 33 ms on a T4 (README)                                                             | **Yes**                                                                     |
| Learns from confirmed answers           | Local learning is `fit(rows)` / `calibrate` on **labelled rows** you supply. The _continuous_ learning from LLM answers and human corrections ("vega") is a hosted API or paid licence from embedding.in | **Partly**: local learning means retraining on labelled rows, not automatic |
| Classification / "go back to the owner" | Typed choice / score / yes-no decisions with calibrated probabilities, abstain, conformal prediction set, and `route: auto / review`                                                                     | **Yes** (`route=review` maps to "ask the owner")                            |
| Scam detection                          | No mention of "scam" in the README (search on page: 0 hits). The README itself says that as a prompt-injection gate it underperforms another tool                                                        | **No**: would need our own labelled data and evaluation                     |

Other facts:

- 36,085 stars, 3,228 forks, created 2026-09-18, 3,026 commits, 82 releases, head `e799f059`, not archived;
- text, image, audio and video inputs, 100+ languages;
- optional MCP server;
- a TypeScript directory (`laya-ts`).

The star count is unusually high for a repo created in September 2026. This is noted without judgement; it does not affect the evaluation criteria below.

Evaluation criteria for later:

- (1) accuracy on our own labelled call transcripts, Arabic and English;
- (2) added latency per decision;
- (3) runs with no network access;
- (4) abstain/review rate;
- (5) licence of the model weights, not just the code (**not verified** yet).

---

## 10. What could NOT be verified

1. Twilio Programmable Voice rates for **Egypt** and **Saudi Arabia**: the values were blank in fetched page text. SIP-trunk rates and third-party figures are given instead.
2. **Telnyx and SignalWire** per-country rates for EG/SA/AE, Telnyx toll-free rates, and Telnyx trial terms. Not published in fetched text, and the pricing API was not called (no account).
3. Telnyx and SignalWire prices came from **search snippets** of their pricing pages, not full page fetches.
4. SignalWire media-stream protocol details from SignalWire's own docs (only a third-party bridge was read).
5. Twilio trial restrictions on a Twilio page (the $15 credit is verified).
6. Deepgram's current streaming rate on Deepgram's own page. Third parties disagree: $0.0077 list vs $0.0048 promo, read in Nov 2026.
7. Deepgram's "<300 ms" STT latency on a Deepgram page.
8. Arabic support for ElevenLabs Flash v2.5, Deepgram Aura-2, Azure, Google and OpenAI TTS/STT. Arabic _dialect quality_ of any TTS (needs real listening tests).
9. OpenAI Realtime latency on an OpenAI page; the 8 kHz μ-law input compatibility; the reported shutdown dates (transcribe models 2027-02-26, `tts-1` 2027-01-06, a "January 2027 gpt-realtime shutdown" mentioned by forasoft). All of these come from third parties.
10. Last-push dates for **pipecat** ("today") and **jambonz-feature-server** ("Nov 19"): not shown on the fetched pages. Asterisk's last activity.
11. jambonz paid-licence terms on jambonz's own site (they come from a third party).
12. vocode-core last push (2024-11-15): secondary sources only, not on the GitHub page.
13. Piper archive date (2025-10-06): secondary sources. The README only confirms that development moved.
14. faster-whisper, moshi and ultravox **streaming** latency on CPU vs GPU in a phone loop. Only batch numbers and vendor claims were found.
15. XTTS-v2 Arabic support (model card not re-fetched). Arabic in moshi.
16. Laya's model-weight licence, and any scam-detection capability.
17. A UK-specific AI-disclosure rule (none found).
18. Exact all-party US state count (sources say 9 to 13).
19. LLM token cost: excluded from all estimates because no model has been chosen.
20. None of the latency targets were measured by this project. All latency figures are third-party or vendor claims.

### Differences from the brief's starting facts (as of 2026-12-01 06:11)

- **piper** was archived in **October 2025**, not August 2025. Its successor `piper1-gpl` is **GPL-3.0**.
- **moshi:** GitHub shows Apache-2.0, but the repo has both Apache and MIT licence files, and the weights are CC-BY 4.0.
- **asterisk / freeswitch:** GitHub shows NOASSERTION. The actual texts are GPLv2 + commercial and MPL 1.1.
- **jambonz** has no single main repo, and its official self-hosted build now needs a paid licence (third-party source).
- **All star counts** match the brief within rounding.
