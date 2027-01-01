# Zero real-time pipeline prototype

Built 2026-12-29 Cairo after Ansy: «ماتعملوا» + does Blood help realtime?
Original code, stdlib only, synthetic stand-ins. No real mic/camera/screen yet,
no push, nothing published.

## What it does

- Input in chunks: text, audio-frame stand-ins (energy + partial transcript,
  silence ignored), screen-change events (400-cell grid stand-in), file events.
- **Instant ack before anything**: ack emitted synchronously on submit,
  decision and answer stream after it. User never waits for the full answer.
- **Blood core routes** each meaningful chunk via
  `~/workspace/zero-blood-core/zero_blood_shell.py` (safety gate + fallback).
  Block/ask-confirm decisions stop the stream before any partial.
- **Partial results stream** token by token (generated stand-in text).
- **Interrupt/redirect**: user barges in mid-stream, stream cancels, new
  request re-routes (measured: story -> media redirect 50/50).
- **Live screen**: re-decision only when >2% of cells change; small changes
  ignored (5,000 ignored, 1 initial re-decision in bench).
- **Format intake by magic bytes**: txt/json/csv/pdf/zip/docx/xlsx/pptx/
  png/jpg/mp3/wav/mp4/code (docx/xlsx/pptx distinguished by zip contents).
- **Output format selection** from the request (pdf/mp4/xlsx/mp3/png/...).

## Measured (synthetic, bench.json)

- Time to first ack: p50 **0.009 ms**, p95 0.015 ms (n=60)
- Time to first partial: p50 **2.211 ms**, p95 16.525 ms (n=60; p95 is
  Blood process-spawn variance)
- Decision latency: Blood p50 **1.645 ms** / p95 5.222 ms vs Python
  fallback p50 **0.029 ms** / p95 0.054 ms (n=100 each)
- Interrupt latency: p50 **0.873 ms**, p95 1.965 ms (n=50);
  cancellation correct **50/50**, redirect to media **50/50**
- Events: **134,881 events/sec** (10,000 screen+silence events, no decision)
- Format detection **16/16** synthetic headers, 14 formats;
  output selection **6/6**

## Does Blood help realtime? Honest answer

Not on raw decision speed today: spawning the Blood binary per decision
costs ~1.6 ms vs 0.03 ms for the in-process fallback (~55x slower), and it
is the p95 tail on first partial. What Blood gives is the small pinned core
(287,920-byte binary), no file/network services, warm check 10-13 ms for
agent edits, and one contract shared with the fallback. The ack-first design
hides decision latency from the user (ack 0.009 ms regardless), so Blood
does not hurt perceived realtime; it just does not speed it up yet.

Fix that makes Blood a realtime win: resident Blood process reading JSON
lines (current binary is one-shot read-all stdin), or batch decisions per
phrase instead of per chunk. Until then: ack + fallback-speed path for the
hottest loop, Blood decision in parallel, safety gate above both.

## Blood's own realtime pieces (ideas only, licence unverified, nothing copied)

- `anomalyco/blood-web` (experimental): streaming, LiveSession, SSE,
  Web Audio / AudioWorklet, Canvas, WebGL2 — the shape Zero needs for live
  voice + screen in a browser shell.
- Official Blood packages: `audio`, `image`, `motion`, `ui`, `tui` —
  native realtime surfaces if they mature.
- Community `sgl-blood`: audio/capture pieces.
- Risks: Blood is early pre-alpha, no backward compatibility before 1.0,
  ownership-checker gaps, unaudited TLS/crypto, Windows experimental.
  Treat all of these as idea sources and isolated trials only; pin versions,
  keep Rust/Python safety gate and fallback, no secrets/accounts through Blood.

## Limits

- Stand-ins only: no microphone, camera, real screen, or real model tokens.
- Partial text is generated filler, not Zero generation quality.
- Screen grid is synthetic; real tree-first perception + screen-diff skill
  (`~/workspace/zero-screen-diff/`) still to wire.
- Format detection is header sniffing; content parsing per format not done.
- Single session, in-process; no network transport (SSE/WebSocket) yet.

## Next wiring

1. Mute: SSE endpoint streaming ack/decision/partial/cancelled events to the
   new Linger-structure UI; composer interrupt button + voice barge-in.
2. Mute Phone: accessibility-tree events as screen chunks, wake/voice frames
   as audio chunks, flame indicator driven by ack->final window.
3. Resident Blood line-mode process; re-measure decision p50/p95.
4. Real voice pack frames + eye screen-diff replacing stand-ins; measure
   first-ack/first-partial/interrupt on Ansy's iPhone, battery included.
