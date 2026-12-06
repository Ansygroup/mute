#!/usr/bin/env node
// GitHub trending scout: list today's/this week's trending repos with stars.
// Usage: trending-scout.mjs [--since daily|weekly|monthly] [--limit N] [--json] [--fixture FILE]
// Online mode fetches https://github.com/trending; --fixture parses a saved page instead (tests).
import { readFileSync } from "node:fs";

const args = process.argv.slice(2);
let since = "daily", limit = 10, json = false, fixture = null;
for (let i = 0; i < args.length; i++) {
  if (args[i] === "--since") since = args[++i];
  if (args[i] === "--limit") limit = Number(args[++i]);
  if (args[i] === "--json") json = true;
  if (args[i] === "--fixture") fixture = args[++i];
}

export function parseTrending(html) {
  const repos = [];
  const articles = html.split("<article").slice(1);
  for (const a of articles) {
    const nameMatch = a.match(/<h2[^>]*>[\s\S]*?<a[^>]*href="\/([^"]+)"/);
    const descMatch = a.match(/<p class="[^"]*">([\s\S]*?)<\/p>/);
    const langMatch = a.match(/programmingLanguage"[^>]*>([^<]+)</);
    const starsMatch = a.match(/aria-label="star"[\s\S]*?>([\d,kmKM.]+)</) || a.match(/([\d,]+)\s*<\/span>\s*stars/i);
    const todayMatch = a.match(/([\d,]+)\s*stars?\s*(today|this week|this month)/i);
    if (!nameMatch) continue;
    repos.push({
      repo: nameMatch[1].trim(),
      description: descMatch ? descMatch[1].replace(/<[^>]+>/g, "").trim() : "",
      language: langMatch ? langMatch[1].trim() : "",
      stars: starsMatch ? starsMatch[1].replace(/[^\d.kmKM]/g, "") : "",
      starsPeriod: todayMatch ? todayMatch[1].replace(/,/g, "") : "",
    });
    if (repos.length >= 50) break;
  }
  return repos;
}

let html;
if (fixture) {
  html = readFileSync(fixture, "utf8");
} else {
  const res = await fetch(`https://github.com/trending?since=${since}`);
  if (!res.ok) { console.error(`trending fetch failed: HTTP ${res.status}`); process.exit(1); }
  html = await res.text();
}
const repos = parseTrending(html).slice(0, limit);
if (!repos.length) { console.error("no trending repos parsed"); process.exit(1); }
if (json) console.log(JSON.stringify(repos, null, 2));
else for (const [i, r] of repos.entries())
  console.log(`${i + 1}. ${r.repo} ${r.starsPeriod ? `(+${r.starsPeriod})` : ""}${r.language ? ` [${r.language}]` : ""}\n   ${r.description}`);
