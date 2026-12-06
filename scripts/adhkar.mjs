#!/usr/bin/env node
// Morning and evening adhkar (أذكار الصباح والمساء), built-in and offline.
// Usage: adhkar.mjs [--morning|--evening] [--json]
const args = process.argv.slice(2);
let period = "morning", json = false;
for (const arg of args) {
  if (arg === "--morning") period = "morning";
  else if (arg === "--evening") period = "evening";
  else if (arg === "--json") json = true;
  else { console.error("usage: adhkar.mjs [--morning|--evening] [--json]"); process.exit(1); }
}
const ADHKAR = {
  morning: [
    { text: "آية الكرسي: الله لا إله إلا هو الحي القيوم، لا تأخذه سنة ولا نوم...", count: 1 },
    { text: "سورة الإخلاص والمعوذتين", count: 3 },
    { text: "أصبحنا وأصبح الملك لله، والحمد لله، ولا إله إلا الله وحده لا شريك له، له الملك وله الحمد وهو على كل شيء قدير", count: 1 },
    { text: "اللهم بك أصبحنا وبك أمسينا، وبك نحيا وبك نموت وإليك النشور", count: 1 },
    { text: "سبحان الله وبحمده", count: 100 },
  ],
  evening: [
    { text: "آية الكرسي: الله لا إله إلا هو الحي القيوم، لا تأخذه سنة ولا نوم...", count: 1 },
    { text: "سورة الإخلاص والمعوذتين", count: 3 },
    { text: "أمسينا وأمسى الملك لله، والحمد لله، ولا إله إلا الله وحده لا شريك له، له الملك وله الحمد وهو على كل شيء قدير", count: 1 },
    { text: "اللهم بك أمسينا وبك أصبحنا، وبك نحيا وبك نموت وإليك المصير", count: 1 },
    { text: "أعوذ بكلمات الله التامات من شر ما خلق", count: 3 },
  ],
};
const list = ADHKAR[period];
if (json) { console.log(JSON.stringify({ period, adhkar: list }, null, 2)); process.exit(0); }
console.log(period === "morning" ? "أذكار الصباح" : "أذكار المساء");
list.forEach((d, i) => console.log(`${i + 1}. ${d.text} (${d.count}x)`));
