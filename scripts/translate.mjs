#!/usr/bin/env node
// Quick translator (Arabic <-> English and more) via the free MyMemory API, no key.
// Usage: translate.mjs "text" [--to LANG] [--from LANG] [--fixture FILE] [--json]
// Direction auto-detects: Arabic text -> en, anything else -> ar.
import { readFileSync } from 'node:fs';

const args = process.argv.slice(2);
let from = null,
  to = null,
  fixture = null,
  json = false;
const words = [];
for (let i = 0; i < args.length; i++) {
  if (args[i] === '--from') from = args[++i];
  else if (args[i] === '--to') to = args[++i];
  else if (args[i] === '--fixture') fixture = args[++i];
  else if (args[i] === '--json') json = true;
  else words.push(args[i]);
}
const text = words.join(' ').trim();
if (!text) {
  console.error('usage: translate.mjs "text" [--to LANG] [--from LANG]');
  process.exit(1);
}
if (!from || !to) {
  const hasArabic = /[؀-ۿ]/.test(text);
  from = from || (hasArabic ? 'ar' : 'en');
  to = to || (hasArabic ? 'en' : 'ar');
}

let payload;
if (fixture) {
  payload = JSON.parse(readFileSync(fixture, 'utf8'));
} else if (process.env.MUTE_TRANSLATE_ONLINE !== 'true') {
  console.error(
    'online translation is off; set MUTE_TRANSLATE_ONLINE=true to send text to MyMemory',
  );
  process.exit(1);
} else {
  const res = await fetch(
    `https://api.mymemory.translated.net/get?q=${encodeURIComponent(text)}&langpair=${encodeURIComponent(from)}|${encodeURIComponent(to)}`,
  );
  if (!res.ok) {
    console.error(`translate fetch failed: HTTP ${res.status}`);
    process.exit(1);
  }
  payload = await res.json();
}
const translated = payload?.responseData?.translatedText;
if (!translated) {
  console.error('no translation in response');
  process.exit(1);
}
if (json) console.log(JSON.stringify({ from, to, text, translated }, null, 2));
else console.log(`${translated}`);
