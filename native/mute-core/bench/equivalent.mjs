// Node/OpenSSL equivalent of `mute-core bench-hash`: same framing
// (prev || seq_u64_le || len_u32_le || chunk), same input, heads must match.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
const [file, recordS, roundsS] = process.argv.slice(2);
const record = Number(recordS);
const rounds = Number(roundsS);
const data = readFileSync(file);
const start = performance.now();
let prev = Buffer.alloc(32);
let seq = 0n;
for (let r = 0; r < rounds; r++) {
  for (let off = 0; off < data.length; off += record) {
    const chunk = data.subarray(off, Math.min(off + record, data.length));
    const head = Buffer.alloc(44);
    prev.copy(head, 0);
    head.writeBigUInt64LE(seq, 32);
    head.writeUInt32LE(chunk.length, 40);
    prev = createHash('sha256').update(head).update(chunk).digest();
    seq += 1n;
  }
}
console.log(`ms=${Math.round(performance.now() - start)} head=${prev.toString('hex')}`);
