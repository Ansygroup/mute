# Zero — Windows measure package v2 (Slice 3 product integration)
Date: 2026-12-29 19:51 Cairo (Ansy). Synthetic only. No network, accounts,
secrets, money, publishing, push or merge. Scope: hub `zero/` only.

## What changed vs v1
v1 measured decision speed + format detect + folder size, with no pass/fail.
v2 measures Ansy's five pillars against explicit thresholds, writes
`results/windows-measure.json` (schema `zero-windows-measure/2`), and exits
0 = all thresholds pass, 1 = a threshold failed, 2 = a required skill is
missing/broken (reported in `errors`, numbers never invented).

## Files (uploaded to hub zero/)
- `measure_windows.py` — 8459 bytes, sha256 9ae4741665a90f859ce315810e934351d08f044783a8aed6433443ba7c3766c1
- `run-tests.bat` — 559 bytes, sha256 ff5e750a4947392b9a294e25c330e4b4a079c61cf13b98376837d8ea516f9721
- `run-tests.ps1` — 674 bytes, sha256 9d4ad359fe68425d049580697c170e64321b2a7928c6c0ad5477d43c0d354165
- `results/windows-measure.json` — LOCAL Linux synthetic run (see below),
  3851 bytes, sha256 454124ffaa227587997f9219201793e63dc3e49c7dcd3fe4d87d383f0a208d12.
  It is overwritten by Ansy's Windows run; it is NOT a Windows result.
Skills it imports (already in hub zero/skills/): zero_context_evolution,
zero_blood_shell, zero_realtime. Stdlib only, zero external dependencies.

## Thresholds (five pillars + Blood gate)
| Pillar | Threshold |
|---|---|
| Context | recall@5 >= 0.90; avg pack <= 2048 B; reduction vs top-k full text >= 50% |
| Lightness | package (zero/, results excluded) <= 10,000,000 B; external deps = 0 |
| Speed | decision p95 <= 5 ms (300 samples); context pack p95 <= 20 ms (200) |
| Evolution | accept/reject >= 0.90; rollback = 1.0; consent checks = 1.0 |
| Real-time | format detect = 1.0 (5/5); add-and-visible >= 0.95 (20 trials); add+query p50 <= 50 ms |
| Blood gate | safety cases = 1.0 (delete/pay/password/Arabic-delete gated); engine honest |

## Blood fallback — honest
The Blood binary is Linux-built; there is no Windows Blood build yet. On
Windows `engine=fallback` is the EXPECTED path: the Python safety gate, not
Blood. The JSON records `engines_seen`, `blood_claimed` (true only if every
decision came from Blood) and `fallback_is_expected_on_windows`. Nobody may
report a fallback number as a Blood number. Secrets/accounts/money/publishing
never pass through Blood or this script.

## Local evidence (Linux, synthetic, run from /tmp against the package tree)
Exit 0, checks 14/14, errors {}.
- Context: recall@5 360/360 (en/ar/global 120/120 each), avg pack 986.8 B,
  reduction vs top-k full text 70.69%. Hard probe unseen paraphrase 0/60 —
  the known semantic failure, kept in the JSON, not hidden.
- Lightness: package 107,944 B / 10 files (local copy incl. 7 skills),
  graph serialised 10,691 B, external deps 0.
- Speed: decision fallback p50 0.0277 ms, p95 0.0479 ms (300);
  pack p50 0.302 ms, p95 0.436 ms (200).
- Evolution: accept/reject 24/24, rollback 6/6, consent 4/4, canaries 6/6.
- Real-time: format detect 5/5, add-and-visible 20/20, add+query p50 0.582 ms.
- Blood gate: safety 4/4, engines_seen=[fallback], blood_claimed=false.
Missing-skill probe (script alone, no skills/): exit 2, three
ModuleNotFoundErrors recorded, all_thresholds_pass=false. No fake pass.

## Ansy's one step on Windows (still needed)
Run `zero\run-tests.bat` on his PC (Python from python.org, "Add to PATH").
It writes `zero\results\windows-measure.json` with `on_windows=true`.
Until that file exists, there are NO Windows numbers — only the Linux
synthetic ones above. Then Muse/Instinct read it via the hub and compare
against the same thresholds; a failed threshold is reported as failed.

## Limits
Synthetic corpus only (in-lexicon recall is not semantic understanding;
unseen paraphrase 0/60). Not real ASR/TTS/eye, not battery, not iPhone,
not the generative model. Thresholds are product gates for this package,
not proof Zero is complete or legendary.
