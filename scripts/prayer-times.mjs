#!/usr/bin/env node
// Prayer times for a city via the free aladhan.com API (no key).
// Usage: prayer-times.mjs [--city NAME] [--country NAME] [--method N] [--fixture FILE] [--json]
// Default method 5 = Egyptian General Authority of Survey. Also shows the Hijri date.
import { readFileSync } from 'node:fs';

const args = process.argv.slice(2);
let city = process.env.MUTE_CITY || 'Cairo',
  country = process.env.MUTE_COUNTRY || 'Egypt',
  method = '5',
  fixture = null,
  json = false;
for (let i = 0; i < args.length; i++) {
  if (args[i] === '--city') city = args[++i];
  if (args[i] === '--country') country = args[++i];
  if (args[i] === '--method') method = args[++i];
  if (args[i] === '--fixture') fixture = args[++i];
  if (args[i] === '--json') json = true;
}

let payload;
if (fixture) {
  payload = JSON.parse(readFileSync(fixture, 'utf8'));
} else {
  const res = await fetch(
    `https://api.aladhan.com/v1/timingsByCity?city=${encodeURIComponent(city)}&country=${encodeURIComponent(country)}&method=${encodeURIComponent(method)}`,
  );
  if (!res.ok) {
    console.error(`prayer-times fetch failed: HTTP ${res.status}`);
    process.exit(1);
  }
  payload = await res.json();
}
const timings = payload?.data?.timings;
if (!timings) {
  console.error('no timings in response');
  process.exit(1);
}
const hijri = payload.data.date?.hijri;
const NAMES = [
  ['Fajr', 'الفجر'],
  ['Sunrise', 'الشروق'],
  ['Dhuhr', 'الظهر'],
  ['Asr', 'العصر'],
  ['Maghrib', 'المغرب'],
  ['Isha', 'العشاء'],
];
const result = {
  city,
  country,
  hijri: hijri ? `${hijri.day} ${hijri.month?.en ?? ''} ${hijri.year} هـ`.trim() : null,
  prayers: Object.fromEntries(NAMES.map(([en, ar]) => [en, { ar, time: timings[en] }])),
};
if (json) {
  console.log(JSON.stringify(result, null, 2));
  process.exit(0);
}
console.log(`Prayer times for ${city}, ${country}${result.hijri ? ` — ${result.hijri}` : ''}`);
for (const [en, { ar, time }] of Object.entries(result.prayers))
  console.log(`${ar} (${en}): ${time}`);
