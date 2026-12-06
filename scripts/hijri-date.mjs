#!/usr/bin/env node
// Hijri date: Gregorian -> tabular Islamic (civil) calendar conversion, offline, no API.
// Usage: hijri-date.mjs [--date YYYY-MM-DD] [--json]
// Note: tabular calendar may differ by +-1 day from the Umm al-Qura (moon-sighting) calendar.
const args = process.argv.slice(2);
let dateStr = null, json = false;
for (let i = 0; i < args.length; i++) {
  if (args[i] === "--date") dateStr = args[++i];
  if (args[i] === "--json") json = true;
}
const date = dateStr ? new Date(`${dateStr}T12:00:00Z`) : new Date();
if (Number.isNaN(date.getTime())) { console.error("bad date, use YYYY-MM-DD"); process.exit(1); }

const MONTHS = ["Muharram", "Safar", "Rabi al-Awwal", "Rabi al-Thani", "Jumada al-Ula", "Jumada al-Akhirah", "Rajab", "Shaban", "Ramadan", "Shawwal", "Dhul Qadah", "Dhul Hijjah"];
const MONTHS_AR = ["محرم", "صفر", "ربيع الأول", "ربيع الثاني", "جمادى الأولى", "جمادى الآخرة", "رجب", "شعبان", "رمضان", "شوال", "ذو القعدة", "ذو الحجة"];

// Julian day number at noon UTC.
const jd = Math.floor(date.getTime() / 86400000) + 2440588;
// Tabular Islamic (civil) epoch, 16 July 622 CE (Julian).
const l = jd - 1948440 + 10632;
const n = Math.floor((l - 1) / 10631);
const l2 = l - 10631 * n + 354;
const j = Math.floor((10985 - l2) / 5316) * Math.floor((50 * l2) / 17719) + Math.floor(l2 / 5670) * Math.floor((43 * l2) / 15238);
const l3 = l2 - Math.floor((30 - j) / 15) * Math.floor((17719 * j) / 50) - Math.floor(j / 16) * Math.floor((15238 * j) / 43) + 29;
const month = Math.floor((24 * l3) / 709);
const day = l3 - Math.floor((709 * month) / 24);
const year = 30 * n + j - 30;

const result = {
  gregorian: date.toISOString().slice(0, 10),
  hijri: { day, month, monthName: MONTHS[month - 1], monthNameAr: MONTHS_AR[month - 1], year, note: "tabular calendar, may differ by 1 day from moon-sighting" },
};
if (json) { console.log(JSON.stringify(result, null, 2)); process.exit(0); }
console.log(`${result.gregorian} = ${day} ${MONTHS_AR[month - 1]} ${year} هـ (${day} ${MONTHS[month - 1]} ${year} AH)`);
