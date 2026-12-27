# Integration plan (not applied; original untouched)

Local copy read: `~/workspace/projects/mute/local-full-2026-12-25/repo` @ `7afdf68`.
Re-verify against fresh main before any batch; line numbers will move.

## Current receive paths (read only)
- WhatsApp linked: `src/providers/chat-sdk/whatsapp.ts` `createWhatsAppLinkedTransport` (:97), `poll` (:790), no webhook (:806).
- WhatsApp/Telegram via chat-sdk: `src/providers/chat-sdk/index.ts` `createChatSdkTransport` (:452), Telegram polling (:768), webhook `receive` (:816), `post` (:1105).
- Combined: `src/providers/chat-sdk/combined.ts` `combineMessagingTransports` (:3).
- Port contract: `src/ports/messaging.ts` `InboundMessage`, `MessagingTransport.poll/receive/post`.
- Channel core: `src/server/channels.ts` `createChannels` (:301), durable `channel_inbox`/`channel_outbox`, `acceptMessage` (:865), `inboxStep` (pending -> submit), `outboxStep` (claim -> transport.post), `registerRoutes` (:2124, webhook -> accept -> drain).
- Seam: `ChannelOptions.submit` (channels.ts, options interface) is injected in
  `src/server/composition.ts` `createChannels(pool, {...})` (:3977) as
  `submit: async (...) => (await userMessages.submit(...)).turnId` (:4046).
- Turn execution: `userMessages` = `createUserMessageService` (composition :2756);
  workers `startThreadWorkers` (:2845); runtime `createAgentRuntime` /
  `runTurn` in `src/runtime/index.ts` (:361/:487); memory hook
  `prepareMemory` (runtime :430, wired composition :1295 to `memoryRecall.prepare`,
  brief shape `src/ports/memory-recall.ts` `MemoryBrief`).

## Swap point
Wrap only the injected `submit` in composition.ts with `createEngineSwap`
(flag `MUTE_ENGINE_SWAP=1`, default off = exact legacy passthrough), and wrap
`prepareMemory` with `wrapPrepareMemory`. Nothing in providers, inbox/outbox,
approvals, pairing or delivery changes. Kernel (Rust, std-only) plans and
returns refs; memory/index/cache supply the card; evolution gate receives a
trace and never auto-applies. Risky text, answers and attachments keep legacy
semantics; kernel failure falls back to legacy; abort stops before legacy.

## Batch shape for a future PR (Ansygroup/mute, muse/* draft)
1. `src/server/engine-swap.ts` (adapter, TS port of `src/engine-adapter.mjs`).
2. `src/server/engine-kernel-client.ts` + Rust kernel source under
   `native/engine-kernel/` built in CI, binary path via env, absent = fallback.
3. composition.ts: two wrapped call sites behind the flag.
4. Tests beside existing channel tests; no workflow files (app cannot write them).

## CI plan
- Unit: adapter tests (flag off identity, cache scope, risk, fallback, abort,
  dedupe, answer/attachment bypass, brief trim) + Rust kernel tests.
- Existing channel/inbox/outbox/approval suites unchanged and green.
- DB tests with TEST_DATABASE_URL where CI provides it; state if skipped.
- Flag-off byte-identical behaviour test; flag-on with stand-in kernel.
- Resource ceilings: card <=4KiB, cache <=1MiB, kernel RSS budget asserted.
- No live WhatsApp/Telegram/model in CI; mocks/stand-ins only.

## Instinct review brief
Review in parallel on the same diff: seam choice (submit vs runTurn),
cache scoping/leak risk, approval bypass risk, dedupe vs DB idempotency,
kernel IPC cost (measured slower in stand-in), flag/rollback, and whether
prepareMemory trimming can drop needed facts. Verdict GO/HOLD with file:line.

## Rollback
Flag off restores exact legacy submit; cards/cache are in-memory only;
no schema change in this batch, so rollback needs no migration.
