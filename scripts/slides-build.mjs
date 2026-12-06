#!/usr/bin/env node
// Build a simple static HTML slideshow from a markdown deck (slides split by
// "---" lines). Idea adapted from Slidev (MIT, https://github.com/slidevjs/slidev,
// 49k+ stars); the renderer here is a small dependency-free implementation.
// Usage: slides-build.mjs --file deck.md --out deck.html [--rtl] [--title "title"]
import { readFileSync, writeFileSync } from "node:fs";

const argv = process.argv.slice(2);
const opts = {};
for (let i = 0; i < argv.length; i++) {
  if (argv[i].startsWith("--")) opts[argv[i]] = argv[++i];
}
const file = opts["--file"], out = opts["--out"];
if (!file || !out) { console.error('usage: slides-build.mjs --file deck.md --out deck.html [--rtl] [--title "title"]'); process.exit(1); }

const rtl = argv.includes("--rtl");
const title = opts["--title"] || "Presentation";
const md = readFileSync(file, "utf8");
const esc = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const renderSlide = (m) => esc(m.trim())
  .replace(/^### (.+)$/gm, "<h3>$1</h3>")
  .replace(/^## (.+)$/gm, "<h2>$1</h2>")
  .replace(/^# (.+)$/gm, "<h1>$1</h1>")
  .replace(/^- (.+)$/gm, "<li>$1</li>")
  .replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>")
  .replace(/\n{2,}/g, "<br>")
  .replace(/(<li>.*<\/li>)(?!<li>)/gs, "<ul>$1</ul>");
const slides = md.split(/^---\s*$/m).filter((s) => s.trim());
if (slides.length === 0) { console.error("no slides in deck"); process.exit(1); }
const total = slides.length;
const pages = slides.map((s, i) => `<section class="slide" data-i="${i}">${renderSlide(s)}<footer>${i + 1}/${total}</footer></section>`).join("\n");
const html = `<!doctype html>
<html lang="${rtl ? "ar" : "en"}"${rtl ? ' dir="rtl"' : ""}>
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
<style>
* { box-sizing: border-box; margin: 0; }
body { font-family: system-ui, sans-serif; background: #0f172a; color: #f8fafc; }
.slide { display: none; min-height: 100vh; padding: 64px 8vw; flex-direction: column; justify-content: center; }
.slide.on { display: flex; }
h1 { font-size: 40px; margin-bottom: 16px; } h2 { font-size: 30px; margin-bottom: 16px; } h3 { font-size: 22px; margin-bottom: 8px; }
li { font-size: 17px; line-height: 1.6; margin: 8px 0; }
footer { margin-top: 32px; font-size: 14px; opacity: .6; }
@media (prefers-reduced-motion: no-preference) { .slide.on { animation: fade 250ms ease-out; } @keyframes fade { from { opacity: 0; } } }
</style></head>
<body>
${pages}
<script>
let i = 0;
const slides = document.querySelectorAll(".slide");
const show = (n) => { i = Math.max(0, Math.min(slides.length - 1, n)); slides.forEach((s, j) => s.classList.toggle("on", j === i)); };
addEventListener("keydown", (e) => { if (["ArrowRight", " "].includes(e.key)) show(i + 1); if (e.key === "ArrowLeft") show(i - 1); });
show(0);
</script>
</body></html>`;
writeFileSync(out, html);
console.log(`Built deck: ${total} slides in ${out}`);
