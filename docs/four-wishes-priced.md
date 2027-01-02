<!-- Target: docs/four-wishes-priced.md in Ansygroup/mute, beside docs/zero-architecture.md.
     Written 31 Dec 2026 by the judge lane. Belongs with the architecture document, not in a task workspace. -->

# The four wishes, priced

Written 31 Dec 2026 for Ahmed's "Zero model" question (several models inside, sub-microsecond answers, big context, image generation). Numbers from measured hardware. The 6us router figure is his own from the 30 Dec run. Timed on the compiled Kotlin rather than on a port - `ZeroRoutingLatencyTest` in `mute-phone` calls `ZeroShadow.decide` and reads the latency the shipped code stamps itself, 8,000 decisions after a 3,000-decision warm-up. Two machines, because one number is a claim that the reader will never meet the other one: on the CI runner the decision is 45us at p50 and 404us at p99, and on the OpenJDK 11 desktop it was written on it is 39us at p50, 261us at p99 and 5us at its floor, with `Safety.isRiskyText` 33 of those 39 - so the four heads are the remaining 6 on that machine. His figure is right about the classifier and too small for the decision as it ships. A number for the phone still needs the phone. The 57us in `docs/zero-architecture.md` is the Python reference port measuring a different thing: it is neither evidence for nor against 6us, and the two figures are not a contradiction.

## 1. "Several models inside"

Resident cost at Q4: 0.6B = 0.48GB, 1.7B = 1.1GB, 4B = 2.5GB. A three-member pool is 4.1GB plus KV. Fits 16GB, not 8GB.

The pool's ceiling is measured. In matched two-model pools the fraction of items no member answers is 43-63% near 0.3B, falling to 5.1% on GSM8K but still 21.6% on MATH-500 at 4B. Rescue mass (the most any perfect selector can add over the best member) stays flat at 6-11% at every scale. So the pool does not stop being the bottleneck until members are 4B, and even then MATH-500 leaves a fifth uncovered.

Counter-evidence to the specialists instinct: five samples from the band's best model cut zero coverage 7.0-16.2 points (62.8% to 46.6% on MATH-500 at 0.3B), while a pool of separately trained models lost to the same-model sample union in 3 of 4 cells. A logistic-regression router over MiniLM embeddings beat the best single member in 9 of 93 pools and scored 0.009 below it on average. Selection-valid intervals certify a population oracle gap of 9.7-30.7 points, and the strongest deployable prompt router recovers 7.5-14.4% of it, with the simultaneous interval for the best of eleven policies touching zero.

Translation: a router over five specialists is worth 0.5-1.6 accuracy points. Escalation and more attempts are where the accuracy is.

## 2. "Answers in under a microsecond"

True for the router, false for everything else by three to four orders of magnitude.

Qwen3-0.6B Q4, Ryzen 7 7840HS, CPU-only llama.cpp: 121.08 tok/s generation, 854.43 tok/s prompt processing. One token is 8,260us, 1,377x a microsecond. On a Celeron N5095 (4 threads): 6.725 tok/s, one token = 148,700us. His real 3,170-token prompt costs 3.7s of prefill on the good laptop, 302s on the weak one.

Sub-microsecond is reachable only by shrinking what exists: 4,096 features x 4 heads is 16,384 multiply-adds dense, which is the 6-9us measured; a real Arabic sentence fires roughly 80-200 features, so a sparse dot is 800 multiply-adds, about 0.2-0.8us. Optimization of the existing design, not a new model.

## 3. "Big context"

Not a window. At 0.6B, fp16 KV is 112 KiB per token (28 layers, 8 KV heads, head_dim 128): 8k = 0.88GiB, 32k = 3.5GiB, 128k = 14GiB, and the model's own max_position is 40,960. Prefill at 854 tok/s: 8k = 9.6s, 128k = 153s, 3.5 hours on the weak box.

Architecture decides this, not size. Qwen2.5-0.5B (2 KV heads, head_dim 64) is 12 KiB per token: 128k costs 1.5GiB. Same parameter count, twelve times cheaper context.

What actually gives big context on a laptop: retrieval. A 17KB BM25 index ranks in 0.140ms and selected 162 of 164 lexically matched requests and 85 of 166 paraphrases. Pull 8 chunks, land at a 2-3k prompt, pay 2.5-3.5s of prefill instead of 153s.

## 4. "Generates images"

A separate model, seconds not microseconds. i7-12700 CPU: SDXS-512 0.82s, SDXL-Turbo 2.5s with OpenVINO plus tiny autoencoder, 10s plain PyTorch. Expect 2-12s on a laptop plus 1-2GB RAM. Not in the answer path, and not a language model.

## The architecture that survives

- Layer 0, deterministic core: no model. Known commands, tool schemas, cache.
- Layer 1, router: the 4-head linear classifier over 4,096 hashed features. 6us today, sub-microsecond once sparse. The only component allowed to be fast, and the only one where a bigger model makes it worse (Qwen2.5 routers 1.5B-14B did not improve classification consistently with capacity under minimal prompting).
- Layer 2, one small model: 0.6B Q4, 0.48GB, 121 tok/s. A 60-token answer is 0.50s on the good laptop, 8.9s on the weak one.
- Layer 3, escalation: 1.7B (1.1GB, 2.852 tok/s measured on the Celeron, about 50 tok/s scaled to the 7840HS) or 4B (2.5GB), triggered by a verifier on the answer, not a pre-answer router. This is where accuracy lives, because zero coverage is the binding constraint.
- Layer 4, retrieval: 8-16k prompt ceiling, not 128k.
- Layer 5, images: on demand, off the answer path.

Two members, not five: 0.6B fast path, 4B escalation, both resident at 3GB. If he wants specialists inside one file, the shape is a fine-grained MoE with shared experts at 0.3-0.9B active and 1.3-5.3B total (one file, memory = total, speed = active). That needs training he does not have yet.

## Targets, in order

1. Measure the router's 6us split: feature extraction versus dot product. If extraction dominates, that is the only place sub-microsecond exists.
2. Re-run the 4B tool-call test with a 20-tool catalog instead of the full one. The 5-of-8 result was a catalog-size failure and is the cheapest win.
3. Measure zero coverage on his own task set. If half his requests have no correct answer from any local member, no router saves the product and the escalation rate is the number that matters.
4. Fix the held-out set before quoting accuracy. At n=24 a measured 79.4% has a 95% interval of plus or minus 16 points.

## Sources

- arxiv.org/abs/2612.22896 (zero coverage, rescue mass, router 9 of 93)
- arxiv.org/abs/2608.08265 (9.7-30.7 certified, 7.5-14.4% recovered)
- arxiv.org/abs/2611.16414 (capacity does not buy routing)
- arxiv.org/abs/2605.27358 (on-device MoE shape)
- tokenspersecond.ai/submission/7df3ee24-80f4-47a0-9ece-4aeb1c3f1d30 (121 tok/s, 854 prefill)
- unland.dev/hub/models/qwen3-06b and /qwen3-17b (6.725 and 2.852 tok/s on the N5095)
- huggingface.co/Qwen/Qwen3-0.6B and /Qwen2.5-0.5B config.json (KV geometry)
- github.com/rupeshs/fastsdcpu (CPU image latencies)
