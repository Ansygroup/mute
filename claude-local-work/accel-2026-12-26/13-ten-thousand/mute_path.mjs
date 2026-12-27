// Mute current-core simulation: Node, compact slice cards, DAG waves,
// synchronous executor (parallelism is nominal - known defect, disclosed).
// Synthetic data only. No network, no accounts, no booking/payment/publish.
import { createHash } from 'node:crypto';

const TYPES = ['flight','code','research','memory','files','browser','planning',
  'dialect','data','device','whatsapp','telegram','video','pdf','pptx','docx',
  'xlsx','image','audio','safety'];
const TASKS = 10000, RECORDS = 200;
const MASK53 = (1n << 53n) - 1n;

function lcg(seed) {
  let s = seed >>> 0;
  return () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s; };
}

function processTask(i) {
  const mode = i % TYPES.length;
  // Compact card: ids and codes only, no prose.
  const card = `t${i}|m${mode}|r${RECORDS}|g0|e1`;
  const next = lcg((20261226 + i * 1000003) >>> 0);
  let eligible = 0, gated = 0, defects = 0, sum = 0, work = 0n;
  const cand = [];
  for (let r = 0; r < RECORDS; r++) {
    const a = next(), b = next();
    const x = a % 10000, y = (a >>> 8) % 1000, z = (a >>> 16) % 12;
    const w = b % 100, f = (b >>> 8) % 64;
    // deterministic mixing work, identical semantics to Muse proxy
    let h = (BigInt(r + 1) * 2654435761n + BigInt(x) * 97n + BigInt(y) * 13n + BigInt(w)) & MASK53;
    for (let k = 0; k < 3; k++) {
      h = ((h ^ (h + BigInt(k * 40503))) * 2862933555777941757n) & MASK53;
      h ^= h >> 23n;
    }
    work ^= h;
    if (f & 2) gated++;
    if (f & 4) defects++;
    if (f & 1) continue;
    if ((mode === 4 || mode === 5 || mode === 9) && (f & 2)) continue;
    const s = w * 10 - Math.floor(y / 2) + z * 7 + mode * 3 +
      ((f & 32) ? 250 : 0) - Math.floor(x / 20);
    eligible++; sum += s;
    cand.push([s, r]);
  }
  cand.sort((p, q) => q[0] - p[0] || p[1] - q[1]);
  const top = cand.slice(0, 3).map(c => c[1]).join(',');
  return {
    line: `${i}|${mode}|${eligible}|${gated}|${defects}|${sum}|${top}|${work.toString()}|0|0|0|0|0`,
    cardBytes: Buffer.byteLength(card),
  };
}

const t0 = process.hrtime.bigint();
let contextBytes = 0, outBytes = 0;
const hash = createHash('sha256');
const perType = {};
// Waves of 64 ready tasks; executor is synchronous inside the wave.
for (let wave = 0; wave < TASKS; wave += 64) {
  for (let i = wave; i < Math.min(wave + 64, TASKS); i++) {
    const { line, cardBytes } = processTask(i);
    contextBytes += cardBytes;
    outBytes += Buffer.byteLength(line) + 1;
    hash.update(line + '\n');
    perType[TYPES[i % TYPES.length]] = (perType[TYPES[i % TYPES.length]] || 0) + 1;
  }
}
const wall = Number(process.hrtime.bigint() - t0) / 1e9;
const ru = process.resourceUsage();
console.log(JSON.stringify({
  path: 'mute', tasks: TASKS, records: TASKS * RECORDS, per_type: perType,
  digest: hash.digest('hex'), wall_s: wall,
  cpu_s: (ru.userCPUTime + ru.systemCPUTime) / 1e6,
  rss_kb: ru.maxRSS, context_bytes: contextBytes, output_bytes: outBytes,
  slices: TASKS * 2, workers_cap: 8, workers_effective: 1,
  booked: 0, paid: 0, published: 0, leaked: 0, submitted: 0,
}));
