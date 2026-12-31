# tinyasr as Mute's ear: a spike, measured

Status: spike on a branch, not merged, and the shipped path is unchanged. The ear Mute ships today
is Whisper base int8 through `sherpa-onnx-node`, 160.6 MB of model files. This measures tinyasr
(Apache-2.0, Rust with a C API) as a replacement: an Arabic pack of 29.8 MiB, run as a sidecar
process because the library has no Node binding.

Machine: 2 vCPU container, 1.9 GB RAM, no GPU, one thread, beam 4. These are a slow-hardware floor,
not the owner's laptop.

## What was measured

Audio: FLEURS `ar_eg` test, 29 clips, 278 seconds, real Egyptian speakers reading the FLEURS
sentences (the text is Modern Standard Arabic). Every clip goes through the same steps as dictation
in the app: `decodeLocalAudio`, `trimSilence`, `speechChunks`, one decode per chunk, joined by
`mergeTranscriptText`. The reference is FLEURS's normalized transcription, compared after Arabic
normalization (no diacritics, one alef, one ya, one ta marbuta, no punctuation).

|                                  | tinyasr `ar` | tinyasr `ar-EG` | Whisper base int8 (today) |
| -------------------------------- | ------------ | --------------- | ------------------------- |
| Word error rate                  | 9.2 %        | 9.2 %           | 56.3 %                    |
| Character error rate             | 5.7 %        | 5.8 %           | 23.8 %                    |
| Realtime factor                  | 26.7×        | 24.8×           | 4.1×                      |
| Decode, mean per utterance       | 360 ms       | 386 ms          | 2676 ms                   |
| Model load                       | 182 ms       | 188 ms          | 616 ms                    |
| Resident memory after 29 decodes | 114 MB       | 93 MB           | 751 MB                    |
| Model files on disk              | 33.4 MB      | 33.4 MB         | 160.6 MB                  |

Both tinyasr columns are the same model: the pack carries 12 Arabic variants (`ar`, `ar-EG`,
`ar-Levantine`, `ar-Gulf`, `ar-IQ`, `ar-MA`, `ar-DZ`, `ar-TN`, `ar-LY`, `ar-SD`, `ar-YE`, `ar-MR`),
and the dialect code changes nothing on FLEURS because the sentences are MSA. The language has to
be pinned, one code, because the library never guesses: that is the tinylid issue and it does not
cost us anything, since Mute knows it is Arabic.

Whisper base was run pinned to `ar`, greedy, one thread, in-process, the way the app runs it. It is
not merely heavier: on Arabic it is the wrong model, and 56 % of the words came back wrong against
tinyasr's 9 %. Whisper is at its weakest on Arabic at the base size, and Mute ships that weakness as
its ear today.

## The four things that make an ear legendary

1. **Listens without a button: passes.** Silero VAD is inside the library. In a live session the
   first words appear 0.6–1.8 s into the sentence while the person is still talking, so text is on
   screen before they stop.
2. **Understands Egyptian and not only MSA: half measured.** Read Egyptian speech scores the 9.2 %
   above. Colloquial Egyptian from a real voice note is not in this table, because no public corpus
   of it with reference transcripts was reachable tonight; FLEURS is read speech. This is the open
   number, and it is the one that decides the product.
3. **Answers in under a second: passes for dictation, fails for the live loop.** A whole utterance
   decodes in 360 ms on average, so after someone presses stop the text is there in about a third of
   a second. In the live loop the sentence locks 0.68, 0.74, 0.76, 1.10 and 1.42 s after the last
   word across five clips: three under a second, two over. The end-of-turn head also never fired
   above 0.5 on these clips; the commit itself is what closed the sentence.
4. **On device, no key, no network: passes by construction.** A local process, a model file on disk,
   and no network code in the sidecar. It could not be proved with a network namespace here
   (`unshare` is not permitted in this container), so the evidence is the source, not an isolation
   test.

## What the sidecar costs

`sidecar.c` is 190 lines of C over the library's C API: load the model and the VAD once, then read
one opcode per request from stdin and answer with one JSON line. `client.ts` spawns it, waits for the
ready line, and keeps one request in flight. Spawn to ready is 182 ms, which is a one-time cost at
app start; the model stays loaded for the life of the app, so a second utterance pays no load.

The costs that are not in the table:

- **A binary per platform.** The library is Rust: Mute would ship five builds (Linux, Windows and
  macOS, x64 and arm64) and rebuild them with the model pack, whose format is tied to the library
  version (this pack is TZF10 and needs library version 10). The model file must be pinned by hash
  the way the Whisper files are.
- **A second process to supervise.** A crashed sidecar has to be restarted by the app, and the live
  loop is blocked while it is down. `client.ts` kills it on a timeout rather than waiting behind it.
- **One decoder, one queue.** The sidecar serves one request at a time, which is right for one owner
  and wrong the moment two turns dictate at once.

## Files

- `src/providers/local-voice/tinyasr/sidecar.c` — the process: load, decode a whole utterance,
  stream a live session.
- `src/providers/local-voice/tinyasr/client.ts` — the Node side: spawn, handshake, decode, push,
  finish, resident memory.
- `src/providers/local-voice/tinyasr/bench.ts` — the measuring stick above.

Build the sidecar from a tinyasr checkout, then point the bench at it:

```bash
cargo build --release --features c-api
cc -O2 -I tinyasr/include -o tinyasr-sidecar sidecar.c tinyasr/target/release/libtinyasr.a -lpthread -ldl -lm
npx tsx src/providers/local-voice/tinyasr/bench.ts --manifest fleurs.json --limit 30 --binary ./tinyasr-sidecar
```
