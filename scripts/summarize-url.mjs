#!/usr/bin/env node
// Summarize a web page: fetch, strip markup, extract title and key sentences. Offline-capable via --fixture.
// Usage: summarize-url.mjs URL [--sentences N] [--fixture FILE] [--json]
import { readFileSync } from 'node:fs';

const args = process.argv.slice(2);
let url = null,
  count = 3,
  fixture = null,
  json = false;
for (let i = 0; i < args.length; i++) {
  if (args[i] === '--sentences') count = Number(args[++i]);
  else if (args[i] === '--fixture') fixture = args[++i];
  else if (args[i] === '--json') json = true;
  else url = args[i];
}
if (!url && !fixture) {
  console.error('usage: summarize-url.mjs URL [--sentences N]');
  process.exit(1);
}

let html;
if (fixture) {
  html = readFileSync(fixture, 'utf8');
} else {
  const res = await fetch(url, { headers: { 'user-agent': 'nod-summarizer/1.0' } });
  if (!res.ok) {
    console.error(`fetch failed: HTTP ${res.status}`);
    process.exit(1);
  }
  html = await res.text();
}
const title = (html.match(/<title[^>]*>([^<]+)<\/title>/i)?.[1] ?? '').trim();

// Readability-lite extraction (idea from kepano/defuddle, MIT): keep the main
// Content block, drop boilerplate, skip junk sentences. Dependency-free.
const BLOCK = /<(article|main)[^>]*>([\s\S]*?)<\/\1>/i;
// The named entities this file decodes. Anything else is left as it stands,
// which is the honest thing for a summarizer: an unknown entity is text a
// person typed, not something to guess at.
const NAMED_ENTITIES = { nbsp: ' ', amp: '&', lt: '<', gt: '>', quot: "'", apos: "'" };
function textOf(fragment) {
  return (
    fragment
      .replace(
        /<(script|style|noscript|svg|nav|header|footer|aside|form|head)[\s\S]*?<\/\1>/gi,
        ' ',
      )
      .replace(
        /<[^>]+(class|id)=["'][^"']*(nav|menu|footer|header|sidebar|comment|cookie|banner|promo|social|share|ad-)["'][\s\S]*?<\/[^>]+>/gi,
        ' ',
      )
      // Decode once, then strip: decoding after stripping re-introduces a tag
      // that was escaped in the source, which is the double-unescape CodeQL
      // flags (js/double-escaping).
      //
      // Once means one pass, not one after another. Sequential replaces turn
      // `&amp;lt;` into `&lt;` and then into `<`, which is the same double
      // unescape from the other side - CodeQL said so on the first version of
      // this fix (js/double-escaping, line 40). A single pass reads each entity
      // where it stands and never re-examines what it produced.
      .replace(/&(#\d+|[a-z]+);/gi, (entity, name) =>
        name[0] === '#'
          ? String.fromCharCode(Number(name.slice(1)))
          : (NAMED_ENTITIES[name.toLowerCase()] ?? entity),
      )
      .replace(/<[^>]+>/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
  );
}
let main = html.match(BLOCK)?.[2];
if (!main) {
  // Fall back to the largest div/section by text length.
  let best = '';
  for (const m of html.matchAll(/<(div|section)[^>]*>([\s\S]*?)<\/\1>/gi)) {
    if (textOf(m[2]).length > textOf(best).length) best = m[2];
  }
  main = best || html;
}
const text = textOf(main) || textOf(html);
const JUNK = /cookie|subscribe|sign up|newsletter|accept all|privacy policy|all rights reserved/i;
const all = text.match(/[^.!?؟]{20,}[.!?؟]/g) ?? [];
const good = all.filter((s) => !JUNK.test(s));
const pool = (good.length ? good : all).map((s, i) => ({ s: s.trim(), i }));
const scored = pool
  .map((entry) => ({ ...entry, score: Math.min(entry.s.length, 200) + (entry.i === 0 ? 40 : 0) }))
  .sort((a, b) => b.score - a.score)
  .slice(0, count)
  .sort((a, b) => a.i - b.i);
const sentences = scored.length ? scored.map((entry) => entry.s) : [text.slice(0, 300)];
if (json) {
  console.log(JSON.stringify({ url, title, summary: sentences }, null, 2));
  process.exit(0);
}
if (title) console.log(title);
console.log('');
for (const s of sentences) console.log(`- ${s.trim()}`);
