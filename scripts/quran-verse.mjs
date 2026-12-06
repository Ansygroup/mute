#!/usr/bin/env node
// Quran verse of the day (or a specific ayah) via the free alquran.cloud API.
// Usage: quran-verse.mjs [--ayah N] [--lang LANG] [--fixture FILE] [--json]
// Default: deterministic verse of the day (1 of 6236 ayahs, by day of year).
import { readFileSync } from "node:fs";

const args = process.argv.slice(2);
let ayah = null, lang = "en.sahih", fixture = null, json = false;
for (let i = 0; i < args.length; i++) {
  if (args[i] === "--ayah") ayah = Number(args[++i]);
  if (args[i] === "--lang") lang = args[++i];
  if (args[i] === "--fixture") fixture = args[++i];
  if (args[i] === "--json") json = true;
}

const TOTAL_AYAHS = 6236;
if (ayah === null) {
  const start = Date.UTC(new Date().getUTCFullYear(), 0, 0);
  const dayOfYear = Math.floor((Date.now() - start) / 86400000);
  ayah = (dayOfYear % TOTAL_AYAHS) + 1;
}
if (!Number.isInteger(ayah) || ayah < 1 || ayah > TOTAL_AYAHS) {
  console.error(`ayah must be 1-${TOTAL_AYAHS}`);
  process.exit(1);
}

let payload;
if (fixture) {
  payload = JSON.parse(readFileSync(fixture, "utf8"));
} else {
  const res = await fetch(`https://api.alquran.cloud/v1/ayah/${ayah}/editions/quran-uthmani,${encodeURIComponent(lang)}`);
  if (!res.ok) { console.error(`quran fetch failed: HTTP ${res.status}`); process.exit(1); }
  payload = await res.json();
}
const editions = payload?.data;
if (!Array.isArray(editions) || editions.length === 0) { console.error("no verse data"); process.exit(1); }
const arabic = editions.find((e) => e.edition?.language === "ar") ?? editions[0];
const translation = editions.find((e) => e.edition?.language !== "ar");
const ref = `${arabic.surah.englishName} ${arabic.surah.number}:${arabic.numberInSurah}`;
const result = {
  reference: ref,
  surahArabic: arabic.surah.name,
  arabic: arabic.text,
  translation: translation ? { text: translation.text, edition: translation.edition.identifier, language: translation.edition.language } : null,
};

if (json) { console.log(JSON.stringify(result, null, 2)); process.exit(0); }
console.log(`${ref} (${result.surahArabic})`);
console.log(result.arabic);
if (result.translation) console.log(`[${result.translation.edition}] ${result.translation.text}`);
