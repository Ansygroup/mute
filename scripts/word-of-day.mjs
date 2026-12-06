#!/usr/bin/env node
// English word of the day with Arabic meaning and example, curated and offline.
// Usage: word-of-day.mjs [--json]
const WORDS = [
  { word: "endeavor", meaning: "محاولة / مسعى", example: "Every endeavor requires patience." },
  { word: "serendipity", meaning: "صدفة سعيدة", example: "Finding this cafe was pure serendipity." },
  { word: "resilient", meaning: "مرن / قادر على التغلب", example: "She stayed resilient through hard times." },
  { word: "meticulous", meaning: "دقيق / متأن", example: "He kept meticulous notes." },
  { word: "ambiguous", meaning: "غامض / ملتبس", example: "The instructions were ambiguous." },
  { word: "pragmatic", meaning: "عملي / واقعي", example: "We need a pragmatic solution." },
  { word: "eloquent", meaning: "بليغ / فصيح", example: "Her eloquent speech moved everyone." },
  { word: "inevitable", meaning: "حتمي / لا مفر منه", example: "Change is inevitable." },
  { word: "curiosity", meaning: "فضول", example: "Curiosity drives discovery." },
  { word: "generosity", meaning: "كرم / سخاء", example: "His generosity knew no bounds." },
  { word: "perseverance", meaning: "مثابرة", example: "Perseverance beats talent." },
  { word: "subtle", meaning: "خفي / دقيق", example: "There was a subtle difference." },
  { word: "thrive", meaning: "يزدهر / ينمو", example: "Plants thrive in sunlight." },
  { word: "wisdom", meaning: "حكمة", example: "Wisdom comes with experience." },
];
const dayOfYear = Math.floor((Date.now() - Date.UTC(new Date().getUTCFullYear(), 0, 0)) / 86400000);
const json = process.argv.includes("--json");
const w = WORDS[dayOfYear % WORDS.length];
if (json) console.log(JSON.stringify({ dayOfYear, ...w }, null, 2));
else console.log(`Word of the day: ${w.word}\nالمعنى: ${w.meaning}\nExample: ${w.example}`);
