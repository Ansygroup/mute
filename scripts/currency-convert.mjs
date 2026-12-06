#!/usr/bin/env node
// Currency conversion via the free open.er-api.com rates API (no key, includes EGP).
// Usage: currency-convert.mjs --amount N --from USD --to EGP [--fixture FILE] [--json]
import { readFileSync } from "node:fs";

const args = process.argv.slice(2);
let amount = 1, from = "USD", to = "EGP", fixture = null, json = false;
for (let i = 0; i < args.length; i++) {
  if (args[i] === "--amount") amount = Number(args[++i]);
  if (args[i] === "--from") from = args[++i].toUpperCase();
  if (args[i] === "--to") to = args[++i].toUpperCase();
  if (args[i] === "--fixture") fixture = args[++i];
  if (args[i] === "--json") json = true;
}
if (!Number.isFinite(amount)) { console.error("amount must be a number"); process.exit(1); }

let payload;
if (fixture) {
  payload = JSON.parse(readFileSync(fixture, "utf8"));
} else {
  const res = await fetch(`https://open.er-api.com/v6/latest/${encodeURIComponent(from)}`);
  if (!res.ok) { console.error(`rates fetch failed: HTTP ${res.status}`); process.exit(1); }
  payload = await res.json();
}
if (payload.result !== "success" || !payload.rates) { console.error("bad rates response"); process.exit(1); }
const rate = payload.rates[to];
if (rate === undefined) { console.error(`unknown currency: ${to}`); process.exit(1); }
const result = {
  amount, from, to, rate,
  converted: Math.round(amount * rate * 100) / 100,
  updated: payload.time_last_update_utc,
};
if (json) { console.log(JSON.stringify(result, null, 2)); process.exit(0); }
console.log(`${amount} ${from} = ${result.converted} ${to} (rate ${rate}, updated ${String(result.updated).slice(0, 16)})`);
