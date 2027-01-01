# Zero finish slice — headroom + MoE head in chat turn
Date: 2026-12-29 17:27 Cairo. Synthetic local prototype only; not Zero complete, not Windows/iPhone measured.
Wired: chat_turn.py imports zero_headroom.pack + zero_moe_head.route; one Zero face, core shared, Blood metadata only (no user text/secrets).
Measured: 6 cases code answer, compound game, delete ask_confirm, recovery block, hello escalate_big, Arabic research answer. Context budget 120, used 110, headroom 10, dropped 2, secret blocked 1, budget never exceeded. Turn p50 0.163ms p95 0.266ms (1000 runs, this VM).
Limits: keyword routing, chars/4 tokens, regex secret, no semantic relevance, not yet in Rust Mute chat path or UI, derivatives are routes/skills not trained models. Next: port gate to Rust chat turn, held-out independent cases, Windows measure.
