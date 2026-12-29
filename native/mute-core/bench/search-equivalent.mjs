// Naive JS equivalent for the search bench: same Arabic normalisation
// rules as crate/src/search.rs, linear scan + same BM25 formula, no index.
// Reads TSV corpus on stdin, query from argv. This is the honest "current
// stack, no native code" comparison for note-sized corpora.
const query = process.argv[2];
const top = Number(process.argv[3] ?? 10);
let raw = '';
process.stdin.setEncoding('utf8');
for await (const chunk of process.stdin) raw += chunk;

const fold = (text) =>
  text
    .replace(/[ً-ٰٓـ]/g, '')
    .replace(/[إأآٱ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/[ىئ]/g, 'ي')
    .replace(/ؤ/g, 'و')
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase();
const tokenize = (text) =>
  fold(text)
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);

const start = performance.now();
const docs = raw
  .split('\n')
  .filter(Boolean)
  .map((line) => {
    const tab = line.indexOf('\t');
    return { id: line.slice(0, tab), tokens: tokenize(line.slice(tab + 1)) };
  });
const terms = [...new Set(tokenize(query))];
const n = docs.length;
const avg = docs.reduce((sum, d) => sum + d.tokens.length, 0) / n;
const df = new Map(terms.map((t) => [t, docs.filter((d) => d.tokens.includes(t)).length]));
const hits = docs
  .map((doc) => {
    let score = 0;
    for (const term of terms) {
      const tf = doc.tokens.filter((t) => t === term).length;
      if (!tf) continue;
      const idf = Math.log((n - df.get(term) + 0.5) / (df.get(term) + 0.5) + 1);
      const norm = 0.25 + 0.75 * (doc.tokens.length / avg);
      score += (idf * (tf * 2.2)) / (tf + 1.2 * norm);
    }
    return { id: doc.id, score };
  })
  .filter((h) => h.score > 0)
  .sort((a, b) => b.score - a.score || (a.id < b.id ? -1 : 1))
  .slice(0, top);
for (const hit of hits) console.log(`${hit.id}\t${hit.score.toFixed(6)}`);
console.error(`ms=${Math.round(performance.now() - start)}`);
