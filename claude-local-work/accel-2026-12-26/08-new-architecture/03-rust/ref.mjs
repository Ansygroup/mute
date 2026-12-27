// Optimized Node reference, same semantics as the Rust mute-pack slice:
// regex tokenization + Set/Map, as the TS core would do it.
// Integer scoring, identical output required.

let input = "";
process.stdin.setEncoding("utf8");
for await (const chunk of process.stdin) input += chunk;

function terms(text) {
  const folded = text
    .toLowerCase()
    .replace(/[ـً-ْٰ]/g, "")
    .replace(/[آأإٱ]/g, "ا")
    .replace(/[ىئ]/g, "ي")
    .replace(/ة/g, "ه")
    .replace(/ؤ/g, "و")
    .replace(/[٠-٩]/g, (d) => String(d.codePointAt(0) - 0x0660))
    .replace(/[۰-۹]/g, (d) => String(d.codePointAt(0) - 0x06f0));
  return folded.match(/[\p{L}\p{N}]+/gu) ?? [];
}

const lines = input.split("\n");
const budget = Number(lines[0].trim());
const query = [...new Set(terms(lines[1] ?? ""))];
const qIndex = new Map(query.map((q, i) => [q, i]));
const chunks = [[]];
for (const line of lines.slice(2)) {
  if (line === "===DOC===") chunks.push([]);
  else chunks[chunks.length - 1].push(line);
}

const df = new Array(query.length).fill(0);
const docs = chunks.map((chunkLines, id) => {
  const ts = terms(chunkLines.join("\n"));
  const tf = new Array(query.length).fill(0);
  let tokens = 0;
  for (const t of ts) {
    tokens += Math.max(1, Math.ceil(t.length / 4));
    const i = qIndex.get(t);
    if (i !== undefined) tf[i] += 1;
  }
  tf.forEach((f, i) => { if (f) df[i] += 1; });
  return { id, set: new Set(ts), tf, tokens };
});

const n = docs.length;
const ranked = [];
for (const d of docs) {
  let score = 0;
  d.tf.forEach((f, i) => {
    if (f) score += Math.floor(Math.floor(f * 1000 / (f + 2)) * Math.floor((n + 1) * 1000 / (df[i] + 1)) / 1000);
  });
  if (score > 0) ranked.push({ ...d, score });
}
ranked.sort((a, b) => b.score - a.score || a.id - b.id);

const picks = [];
const pickedSets = [];
let used = 0;
for (const d of ranked) {
  if (used + d.tokens > budget) continue;
  let dup = false;
  for (const other of pickedSets) {
    let inter = 0;
    const [small, big] = d.set.size < other.size ? [d.set, other] : [other, d.set];
    for (const t of small) if (big.has(t)) inter += 1;
    const union = d.set.size + other.size - inter;
    if (inter && inter * 5 >= union * 4) { dup = true; break; }
  }
  if (dup) continue;
  used += d.tokens;
  pickedSets.push(d.set);
  picks.push(d);
}

const MASK = (1n << 64n) - 1n;
let h = 0xcbf29ce484222325n;
for (const p of picks) {
  console.log(`pick id=${p.id} score=${p.score} tokens=${p.tokens}`);
  for (const v of [BigInt(p.id), BigInt(p.score), BigInt(p.tokens)]) {
    for (let i = 0n; i < 8n; i++) {
      h = ((h ^ ((v >> (i * 8n)) & 0xffn)) * 0x100000001b3n) & MASK;
    }
  }
}
console.log(`picked=${picks.length} total_tokens=${used} checksum=${h.toString(16).padStart(16, "0")}`);
