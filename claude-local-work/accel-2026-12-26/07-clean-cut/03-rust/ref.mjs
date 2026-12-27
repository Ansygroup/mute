// Optimized Node reference with the same semantics as the Rust slice:
// regex tokenization + Map counting (what the TS clean base would do),
// FNV-1a over distinct terms only for the checksum. Reads stdin, prints
// total=<n> distinct=<n> checksum=<16 hex digits>

let input = "";
process.stdin.setEncoding("utf8");
for await (const chunk of process.stdin) input += chunk;

const folded = input
  .toLowerCase()
  .replace(/[\u0640\u064b-\u0652\u0670]/g, "")
  .replace(/[آأإٱ]/g, "ا")
  .replace(/[ىئ]/g, "ي")
  .replace(/ة/g, "ه")
  .replace(/ؤ/g, "و")
  .replace(/[٠-٩]/g, (d) => String(d.codePointAt(0) - 0x0660))
  .replace(/[۰-۹]/g, (d) => String(d.codePointAt(0) - 0x06f0));

const counts = new Map();
let total = 0;
for (const token of folded.match(/[\p{L}\p{N}]+/gu) ?? []) {
  counts.set(token, (counts.get(token) ?? 0) + 1);
  total += 1;
}

const MASK = (1n << 64n) - 1n;
const encoder = new TextEncoder();
let checksum = 0n;
for (const [token, n] of counts) {
  let h = 0xcbf29ce484222325n;
  for (const b of encoder.encode(token)) {
    h = ((h ^ BigInt(b)) * 0x100000001b3n) & MASK;
  }
  checksum = (checksum + h * BigInt(n)) & MASK;
}

console.log(
  `total=${total} distinct=${counts.size} checksum=${checksum.toString(16).padStart(16, "0")}`,
);
