#!/usr/bin/env node
// SEO and social-preview check for a URL: title, meta description, canonical,
// Open Graph and Twitter Card tags, with what is missing. Idea adapted from the
// MIT-licensed metascraper project (https://github.com/microlinkhq/metascraper).
// Usage: seo-check.mjs URL | seo-check.mjs --fixture FILE [--json]
import { readFileSync } from 'node:fs';

const args = process.argv.slice(2);
let fixture = null,
  url = null,
  json = false;
for (let i = 0; i < args.length; i++) {
  if (args[i] === '--fixture') fixture = args[++i];
  else if (args[i] === '--json') json = true;
  else url = args[i];
}

let html;
if (fixture) {
  html = readFileSync(fixture, 'utf8');
} else {
  if (!url) {
    console.error('usage: seo-check.mjs URL | --fixture FILE');
    process.exit(1);
  }
  const res = await fetch(url, {
    headers: { 'user-agent': 'mute-seo-check/1.0' },
    redirect: 'follow',
  });
  if (!res.ok) {
    console.error(`fetch failed: HTTP ${res.status}`);
    process.exit(1);
  }
  html = await res.text();
}

const pick = (re) => {
  const m = html.match(re);
  return m ? m[1].trim() : null;
};
const meta = (key, attr) => {
  const re1 = new RegExp(`<meta[^>]+${attr}=["']${key}["'][^>]+content=["']([^"']*)["']`, 'i');
  const re2 = new RegExp(`<meta[^>]+content=["']([^"']*)["'][^>]+${attr}=["']${key}["']`, 'i');
  return pick(re1) || pick(re2);
};
const result = {
  url: url || null,
  title: pick(/<title[^>]*>([^<]*)<\/title>/i),
  description: meta('description', 'name'),
  canonical:
    pick(/<link[^>]+rel=["']canonical["'][^>]+href=["']([^"']*)["']/i) ||
    pick(/<link[^>]+href=["']([^"']*)["'][^>]+rel=["']canonical["']/i),
  og: {
    title: meta('og:title', 'property'),
    description: meta('og:description', 'property'),
    image: meta('og:image', 'property'),
  },
  twitter: {
    card: meta('twitter:card', 'name'),
    title: meta('twitter:title', 'name'),
    image: meta('twitter:image', 'name'),
  },
};
const missing = [];
if (!result.title) missing.push('title');
if (!result.description) missing.push('meta description');
if (!result.canonical) missing.push('canonical');
if (!result.og.title) missing.push('og:title');
if (!result.og.image) missing.push('og:image');
if (!result.twitter.card) missing.push('twitter:card');
result.missing = missing;
if (json) {
  console.log(JSON.stringify(result, null, 2));
  process.exit(0);
}
const AR = {
  title: 'Title',
  description: 'Description',
  canonical: 'Canonical URL',
  'og:title': 'Social title',
  'og:image': 'Social image',
  'twitter:card': 'Twitter card',
};
console.log(`SEO check${result.url ? ` for ${result.url}` : ''}`);
console.log(`Title: ${result.title || '(none)'}`);
console.log(`Description: ${result.description ? result.description.slice(0, 80) : '(none)'}`);
if (missing.length === 0) console.log('All good — no missing tags.');
else console.log(`Missing: ${missing.map((m) => AR[m] || m).join(', ')}`);
