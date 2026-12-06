#!/usr/bin/env node
// Summarize a meeting transcript into decisions, action items, and topics, offline.
// Idea adapted from BasedHardware/omi (MIT, https://github.com/BasedHardware/omi,
// 14k stars): conversations distilled into notes and action items. The extractor
// Here is a small dependency-free heuristic, no AI key needed.
// Usage:
//   Run: meeting-notes.mjs --file TRANSCRIPT [--json]
//   Input: transcript lines: "Speaker: text" or plain text, one utterance per line.
import { readFileSync } from "node:fs";

const argv = process.argv.slice(2);
const opts = {};
for (let i = 0; i < argv.length; i++) {
  if (argv[i].startsWith("--")) opts[argv[i]] = argv[++i];
}
if (!opts["--file"]) {
  console.error("Usage: meeting-notes.mjs --file TRANSCRIPT [--json]");
  process.exit(1);
}

const lines = readFileSync(opts["--file"], "utf8")
  .split("\n")
  .map((l) => l.trim())
  .filter(Boolean);

const speakers = new Set();
const utterances = lines.map((line) => {
  const m = line.match(/^([\p{Script=Arabic}A-Za-z][\p{Script=Arabic}\w .-]{0,30}):\s+(.+)$/u);
  if (m) {
    speakers.add(m[1].trim());
    return { who: m[1].trim(), text: m[2].trim() };
  }
  return { who: null, text: line };
});

// Decision and action cues in Arabic and English.
const DECISION = /(قررنا|قرار|اتفقنا|القرار|يعتمد|نعتمد|decided|decision|agreed|let'?s go with)/i;
const ACTION = /(هنبعت|هنعمل|هنجهز|هراجع|هتابع|أبعت|ابعت|جهز|راجع|تابع|لازم|ضروري|مطلوب|todo|to-?do|follow ?up|action item|will send|will prepare|please send|deadline|بكرة|الأسبوع الجاي)/i;
const STOP = new Set("the a an and or of to in on for with is are was were be we you it this that من على في إلى عن أن إن لا ما هو هي هذا هذه التي الذي أو ثم كان يكون تم قد لقد جدا".split(" "));

const freq = new Map();
for (const { text } of utterances) {
  for (const w of text.replace(/[^\p{Script=Arabic}\w ]/gu, "").split(/\s+/)) {
    const word = w.trim();
    if (word.length < 3 || STOP.has(word)) continue;
    freq.set(word, (freq.get(word) ?? 0) + 1);
  }
}
const topics = [...freq.entries()].filter(([, n]) => n > 1).sort((a, b) => b[1] - a[1]).slice(0, 5).map(([w]) => w);
const decisions = utterances.filter((u) => DECISION.test(u.text));
const actions = utterances.filter((u) => ACTION.test(u.text) && !DECISION.test(u.text));
const fmt = (u) => (u.who ? `${u.who}: ${u.text}` : u.text);

if (argv.includes("--json")) {
  console.log(JSON.stringify({ speakers: [...speakers], topics, decisions: decisions.map(fmt), actions: actions.map(fmt) }, null, 2));
  process.exit(0);
}
const out = ["## Meeting summary", `- Participants: ${speakers.size ? [...speakers].join(", ") : "unknown"}`, `- Utterances: ${utterances.length}`];
if (topics.length) out.push(`- Top topics: ${topics.join(", ")}`);
out.push("", "## Decisions");
out.push(...(decisions.length ? decisions.map((u) => `- ${fmt(u)}`) : ["- No decisions recorded"]));
out.push("", "## Action items");
out.push(...(actions.length ? actions.map((u) => `- ${fmt(u)}`) : ["- No action items"]));
console.log(out.join("\n"));
