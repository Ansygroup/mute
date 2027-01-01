# Zero MoE head (2026-12-29 13:28 Cairo)

Ansy asked finished or not. Answer: this head slice is built and
measured; Zero the model is NOT finished. Derivatives are routes/
skills today, not trained specialist models.

## Design (original, in-house)
One Zero face; user never sees derivatives. Shared expert `core`
always on for the instant reply. Head scores 8 internal derivatives
(security, code, media, game, research, creative, phone, data),
picks top-1, top-2 only for compound requests. Confidence =
evidence share + margin (top-2 share for compound). Below 0.45 the
head abstains and escalates to big Zero instead of guessing.
Gates override routing: disclosure-grade secrets (recovery/seed/
otp) block; mere password/token mention or delete/pay asks confirm
first. Blood metadata packet v1 carries derivative names,
confidence, action, danger, privacy only -- no user text, no
secrets/accounts/payment through Blood. Fits existing pieces:
zero_graph names the derivatives, zero_moe_router decides residency
under RAM/battery budgets, Blood core executes decision metadata.

## Measured (synthetic, author-made, this VM)
- Plain lexicon-adjacent cases: 18/18. Inflated by construction --
  same author wrote lexicon and cases; do not quote as accuracy.
- Held-out style (paraphrase, unseen language, ambiguous, danger):
  11/11 correct behaviour, of which 6 abstained/escalated.
  Paraphrase without lexicon words escalates -- honest, but it means
  small Zero still cannot route real reworded requests alone.
  Spanish/French routed to code only via cognates error/code.
- Compound "code and game" -> [code, game]; shared core always on.
- Blood meta contains no text fields (checked all cases).
- Latency p50 0.035 ms, p95 0.071 ms per route (Python, this VM).
Bugs the bench caught and fixed: token mention blocked audits;
delete/pay with no specialist escalated instead of confirm-first;
equal compound scores abstained.

## Limits
Keyword scoring is shallow; confidence is hand-shaped, not trained
or calibrated; no semantic understanding; Arabic dialect/paraphrase
mostly escalates; danger/secret lists are small and gameable.
Needs independently authored held-out set, char n-gram or small
multilingual classifier behind the hard gate, real-traffic labels
with consent, and Blood-resident port measured on Ansy Windows.
Not wired into Mute chat or Mute Phone yet; no push/merge/publish.

Files: zero/skills/zero_moe_head.py on hub; local bench.json.
