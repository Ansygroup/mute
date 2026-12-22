#!/usr/bin/env node
// The next prayer and a countdown to it, via the free aladhan.com API (no key).
// Usage: next-prayer.mjs [--city NAME] [--country NAME] [--method N] [--fixture FILE] [--now HH:MM] [--json]
// Counts the five obligatory prayers only. After Isha the next prayer is tomorrow's Fajr.
import { readFileSync } from 'node:fs';

const args = process.argv.slice(2);
let city = process.env.MUTE_CITY || 'Cairo',
  country = process.env.MUTE_COUNTRY || 'Egypt',
  method = '5',
  fixture = null,
  nowArg = null,
  json = false;
for (let i = 0; i < args.length; i++) {
  if (args[i] === '--city') city = args[++i];
  if (args[i] === '--country') country = args[++i];
  if (args[i] === '--method') method = args[++i];
  if (args[i] === '--fixture') fixture = args[++i];
  if (args[i] === '--now') nowArg = args[++i];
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
    console.error(`next-prayer fetch failed: HTTP ${res.status}`);
    process.exit(1);
  }
  payload = await res.json();
}
const timings = payload?.data?.timings;
if (!timings) {
  console.error('no timings in response');
  process.exit(1);
}

const toMin = (hhmm) => {
  const [h, m] = hhmm.split(':').map(Number);
  return h * 60 + m;
};
const NAMES = [
  ['Fajr', 'الفجر'],
  ['Dhuhr', 'الظهر'],
  ['Asr', 'العصر'],
  ['Maghrib', 'المغرب'],
  ['Isha', 'العشاء'],
];
const prayers = NAMES.map(([en, ar]) => ({ en, ar, time: timings[en], min: toMin(timings[en]) }));

let nowMin;
if (nowArg) {
  nowMin = toMin(nowArg);
} else {
  const now = new Date();
  nowMin = now.getHours() * 60 + now.getMinutes();
}

let next = prayers.find((p) => p.min > nowMin);
let inMinutes;
if (next) {
  inMinutes = next.min - nowMin;
} else {
  next = prayers[0];
  inMinutes = next.min + 1440 - nowMin;
}
const current = [...prayers].reverse().find((p) => p.min <= nowMin) || null;

const fmt = (mins) => {
  const h = Math.floor(mins / 60),
    m = mins % 60;
  if (h === 0) return `${m} دقيقة`;
  if (m === 0) return h === 1 ? 'ساعة' : `${h} ساعات`;
  return h === 1 ? `ساعة و${m} دقيقة` : `${h} ساعات و${m} دقيقة`;
};
const result = {
  city,
  country,
  next: { name: next.en, ar: next.ar, time: next.time, inMinutes },
  current: current ? { name: current.en, ar: current.ar, time: current.time } : null,
};
if (json) {
  console.log(JSON.stringify(result, null, 2));
  process.exit(0);
}
console.log(`الصلاة الجاية: ${next.ar} (${next.en}) — ${next.time} (بعد ${fmt(inMinutes)})`);
if (current) console.log(`الفترة الحالية: ${current.ar} (${current.en}) منذ ${current.time}`);
else console.log('الفترة الحالية: قبل الفجر');
