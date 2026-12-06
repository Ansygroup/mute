#!/usr/bin/env node
// Hadith of the day: a curated set of authentic hadith (Bukhari/Muslim), offline.
// Usage: hadith.mjs [--json]
const HADITH = [
  { text: "إنما الأعمال بالنيات، وإنما لكل امرئ ما نوى", source: "متفق عليه" },
  { text: "لا يؤمن أحدكم حتى يحب لأخيه ما يحب لنفسه", source: "متفق عليه" },
  { text: "من كان يؤمن بالله واليوم الآخر فليقل خيرا أو ليصمت", source: "متفق عليه" },
  { text: "المسلم من سلم المسلمون من لسانه ويده", source: "متفق عليه" },
  { text: "لا تغضب، قالها مرارا: لا تغضب", source: "رواه البخاري" },
  { text: "الطهور شطر الإيمان، والحمد لله تملأ الميزان", source: "رواه مسلم" },
  { text: "من سلك طريقا يلتمس فيه علما سهل الله له به طريقا إلى الجنة", source: "رواه مسلم" },
  { text: "خيركم من تعلم القرآن وعلمه", source: "رواه البخاري" },
  { text: "الكلمة الطيبة صدقة", source: "متفق عليه" },
  { text: "إن الله لا ينظر إلى صوركم وأموالكم، ولكن ينظر إلى قلوبكم وأعمالكم", source: "رواه مسلم" },
  { text: "من غشنا فليس منا", source: "رواه مسلم" },
  { text: "المؤمن للمؤمن كالبنيان يشد بعضه بعضا", source: "متفق عليه" },
  { text: "اتق الله حيثما كنت، وأتبع السيئة الحسنة تمحها، وخالق الناس بخلق حسن", source: "رواه الترمذي" },
  { text: "سبع يظلهم الله في ظله يوم لا ظل إلا ظله...", source: "متفق عليه" },
];
const dayOfYear = Math.floor((Date.now() - Date.UTC(new Date().getUTCFullYear(), 0, 0)) / 86400000);
const json = process.argv.includes("--json");
const h = HADITH[dayOfYear % HADITH.length];
if (json) console.log(JSON.stringify({ dayOfYear, ...h }, null, 2));
else console.log(`حديث اليوم:\n${h.text}\n[${h.source}]`);
