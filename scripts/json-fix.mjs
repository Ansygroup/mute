#!/usr/bin/env node
// Repair malformed JSON from model output and print valid JSON, fully offline.
// Idea adapted from josdejong/jsonrepair (ISC, https://github.com/josdejong/jsonrepair):
// Fix instead of retry. This is a small dependency-free implementation.
// Usage:
//   Run: json-fix.mjs --file FILE [--json]
//   Pipe: cat broken.json | json-fix.mjs
import { readFileSync } from "node:fs";

const argv = process.argv.slice(2);
const getArg = (name) => {
  const i = argv.indexOf(name);
  return i >= 0 ? argv[i + 1] : undefined;
};
let input;
if (getArg("--file")) input = readFileSync(getArg("--file"), "utf8");
else input = readFileSync(0, "utf8");

// Extract the first complete JSON value, tolerating prose and code fences.
function extract(text) {
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/);
  if (fenced) return fenced[1];
  const start = text.search(/[{[]/);
  if (start < 0) return null;
  return text.slice(start);
}

// Close unbalanced brackets and strings left by truncation.
function repair(text) {
  let out = "";
  let inString = false;
  let quote = "";
  const stack = [];
  let prevNonSpace = "";
  for (const ch of text) {
    if (inString) {
      if (ch === "\\") {
        out += ch;
        continue;
      }
      if (ch === "\n") {
        // A raw newline ends a truncated string.
        out += '"\n';
        inString = false;
        continue;
      }
      if (ch === quote) inString = false;
      out += ch;
      continue;
    }
    if (ch === '"' || ch === "'") {
      inString = true;
      quote = ch;
      out += ch === "'" ? '"' : ch;
      continue;
    }
    if (ch === "{") stack.push("}");
    else if (ch === "[") stack.push("]");
    else if (ch === "}" || ch === "]") {
      if (stack[stack.length - 1] === ch) stack.pop();
      // Drop unmatched closers.
      else continue;
    }
    out += ch;
    if (!/\s/.test(ch)) prevNonSpace = ch;
  }
  if (inString) out += '"';
  // Drop a trailing key without value ("key":) or trailing comma before closing.
  out = out.replace(/,\s*$/, "");
  out = out.replace(/"[^"]*"\s*:\s*$/, "");
  out = out.replace(/,\s*$/, "");
  while (stack.length) out += stack.pop();
  return out;
}

const extracted = extract(input);
if (!extracted) {
  console.error("No JSON value found in input");
  process.exit(1);
}
// Remove trailing commas before } or ] outside strings.
const noTrailing = extracted.replace(/,\s*([}\]])/g, "$1");
const fixed = repair(noTrailing);
try {
  const parsed = JSON.parse(fixed);
  console.log(argv.includes("--compact") ? JSON.stringify(parsed) : JSON.stringify(parsed, null, 2));
} catch (err) {
  console.error(`Could not repair JSON: ${err.message}`);
  process.exit(1);
}
