#!/usr/bin/env node
// Top Hacker News stories via the official free HN API (no key).
// Usage: hn-top.mjs [--n 10] [--fixture FILE] [--json]
const args = process.argv.slice(2);
let n = 10, fixture = null, json = false;
for (let i = 0; i < args.length; i++) {
  if (args[i] === "--n") n = Number(args[++i]);
  else if (args[i] === "--fixture") fixture = args[++i];
  else if (args[i] === "--json") json = true;
}
import { readFileSync } from "node:fs";
let items;
if (fixture) {
  items = JSON.parse(readFileSync(fixture, "utf8"));
} else {
  const ids = await (await fetch("https://hacker-news.firebaseio.com/v0/topstories.json")).json();
  items = await Promise.all(
    ids.slice(0, n).map((id) => fetch(`https://hacker-news.firebaseio.com/v0/item/${id}.json`).then((r) => r.json())),
  );
}
if (!Array.isArray(items) || !items.length) { console.error("no stories"); process.exit(1); }
const stories = items.slice(0, n).map((s, i) => ({
  rank: i + 1, title: s.title, url: s.url || `https://news.ycombinator.com/item?id=${s.id}`,
  score: s.score, comments: s.descendants ?? 0,
}));
if (json) { console.log(JSON.stringify(stories, null, 2)); process.exit(0); }
console.log("Top Hacker News:");
for (const s of stories) console.log(`${s.rank}. ${s.title} (${s.score} pts, ${s.comments} comments)\n   ${s.url}`);
