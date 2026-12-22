#!/usr/bin/env node
// Watch product prices: record price checks, see the trend, get told when a target is hit.
// Fully offline, stores to $MUTE_DATA_ROOT/price-watch.json (or --file).
// Usage:
//   Add:    price-watch.mjs add "product" --target 900 [--url URL]
//   Check:  price-watch.mjs check "product" --price 850
//   Other:  price-watch.mjs list | history "product" | remove "product" [--json]
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

const argv = process.argv.slice(2);
let file = process.env.MUTE_DATA_ROOT
  ? `${process.env.MUTE_DATA_ROOT}/price-watch.json`
  : `${process.env.HOME}/.local/share/mute/price-watch.json`;
let json = false;
const opts = {};
const args = [];
for (let i = 0; i < argv.length; i++) {
  if (argv[i] === '--file') file = argv[++i];
  else if (argv[i] === '--json') json = true;
  else if (argv[i].startsWith('--')) opts[argv[i]] = argv[++i];
  else args.push(argv[i]);
}
const cmd = args[0];
const opt = (name) => opts[name] ?? null;

let db = { items: [] };
try {
  db = JSON.parse(readFileSync(file, 'utf8'));
} catch {
  // First run: start with an empty list.
}
const save = () => {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify(db, null, 2));
};
const find = (name) => db.items.find((i) => i.name === name);

if (cmd === 'add') {
  const name = args[1],
    target = Number(opt('--target'));
  if (!name || !Number.isFinite(target)) {
    console.error('usage: add "name" --target N [--url URL]');
    process.exit(1);
  }
  if (find(name)) {
    console.error(`"${name}" exists already`);
    process.exit(1);
  }
  db.items.push({ name, target, url: opt('--url'), checks: [] });
  save();
  console.log(`Added "${name}" — target: ${target}`);
} else if (cmd === 'check') {
  const name = args[1],
    price = Number(opt('--price'));
  const item = find(name);
  if (!item || !Number.isFinite(price)) {
    console.error('usage: check "name" --price N');
    process.exit(1);
  }
  const prev = item.checks.at(-1)?.price ?? null;
  item.checks.push({ price, at: new Date().toISOString().slice(0, 10) });
  save();
  const lowest = Math.min(...item.checks.map((c) => c.price));
  const trend =
    prev === null
      ? 'first record'
      : price < prev
        ? `down from ${prev}`
        : price > prev
          ? `up from ${prev}`
          : 'same price';
  const hit = price <= item.target ? ` — target hit (${item.target})! 🎯` : '';
  console.log(`${item.name}: ${price} (${trend}, lowest ${lowest})${hit}`);
} else if (cmd === 'list') {
  if (json) {
    console.log(JSON.stringify(db.items, null, 2));
    process.exit(0);
  }
  if (db.items.length === 0) {
    console.log('No tracked items yet');
    process.exit(0);
  }
  for (const i of db.items) {
    const last = i.checks.at(-1)?.price;
    console.log(
      `${i.name}: target ${i.target}${last !== undefined ? `, last price ${last}` : ''}${i.url ? ` — ${i.url}` : ''}`,
    );
  }
} else if (cmd === 'history') {
  const item = find(args[1]);
  if (!item) {
    console.error(`"${args[1]}" not found`);
    process.exit(1);
  }
  for (const c of item.checks) console.log(`${c.at}: ${c.price}`);
} else if (cmd === 'remove') {
  const n = db.items.length;
  db.items = db.items.filter((i) => i.name !== args[1]);
  if (db.items.length === n) {
    console.error(`"${args[1]}" not found`);
    process.exit(1);
  }
  save();
  console.log(`Removed "${args[1]}"`);
} else {
  console.error('commands: add | check | list | history | remove');
  process.exit(1);
}
