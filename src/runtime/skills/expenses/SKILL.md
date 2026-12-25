---
name: expenses
description: Track spending with categories and totals. Use when the owner mentions money they spent, asks "how much did I spend", or wants a daily/monthly expense summary.
---

# Expenses

- `node /opt/mute/scripts/expenses.mjs add 250 food lunch` logs an expense (default currency EGP, `--currency` to change), `list [N]` shows recent, `total [--month YYYY-MM]` sums by category; `--json` for machine use.
- Data lives in ~/.mute-expenses.jsonl (an existing ~/.nod-expenses.jsonl keeps being used until the new file exists) (append-only JSONL), fully offline.
- Answer in Arabic when the owner writes in Arabic; categories stay in the owner's words.
- Combine with currency-convert when the owner spends in a foreign currency.
