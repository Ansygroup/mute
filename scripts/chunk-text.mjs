#!/usr/bin/env node
// Split a text or markdown file into overlapping chunks, ready for retrieval
// (RAG) or long-document work. Idea adapted from LangChain's text splitters
// (MIT, https://github.com/langchain-ai/langchain, 100k+ stars); the splitter
// Here is a small dependency-free implementation, not copied code.
// Usage: chunk-text.mjs --file FILE [--size N] [--overlap N] [--json]
import { readFileSync } from "node:fs";

const argv = process.argv.slice(2);
const opts = {};
for (let i = 0; i < argv.length; i++) {
  if (argv[i].startsWith("--")) opts[argv[i]] = argv[++i];
}
const file = opts["--file"];
if (!file) { console.error('usage: chunk-text.mjs --file FILE [--size N] [--overlap N] [--json]'); process.exit(1); }
const size = Number(opts["--size"]) || 800;
const overlap = Number(opts["--overlap"]) || 100;
if (size <= 0 || overlap >= size) { console.error("size must be > 0 and overlap < size"); process.exit(1); }

const text = readFileSync(file, "utf8");
const paragraphs = text.split(/\n{2,}/).map((p) => p.trim()).filter(Boolean);
const chunks = [];
let current = "";
for (const p of paragraphs) {
  if (current && (current.length + p.length + 2) > size) {
    chunks.push(current);
    current = overlap > 0 ? current.slice(-overlap) + "\n\n" + p : p;
  } else {
    current = current ? current + "\n\n" + p : p;
  }
}
if (current) chunks.push(current);

if (argv.includes("--json")) { console.log(JSON.stringify(chunks.map((c, i) => ({ chunk: i + 1, chars: c.length, text: c })), null, 2)); process.exit(0); }
console.log(`${chunks.length} chunks (size ${size}, overlap ${overlap})`);
for (let i = 0; i < chunks.length; i++) console.log(`#${i + 1} (${chunks[i].length} chars): ${chunks[i].slice(0, 60)}…`);
