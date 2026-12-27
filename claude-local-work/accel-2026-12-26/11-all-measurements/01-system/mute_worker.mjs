#!/usr/bin/env node
// Original Mute-current-slice worker: 20 slices, larger card per slice, same synthetic records.
// Modes: ping | task N | echo-server PORTFILE | echo-client PORT SIZE COUNT
import { createHash } from "node:crypto";
import net from "node:net";
import fs from "node:fs";

const CARD = ("mute-slice-card: goal=classify+hash synthetic records; kernel=rules+tools46+" +
  "history-summary+channel-state+device-state+presence; rules=evidence-hash,no-spend," +
  "no-publish,approval-gates; output=digest+counts+indicator; verify=independently; ");
const SLICES = 20;
const mode = process.argv[2];

function task(n) {
  let x = 20261226; const recs = [];
  for (let i = 0; i < n; i++) { x = (Math.imul(1103515245, x) + 12345) & 0x7fffffff; recs.push([i, x % 1000, (x >> 7) % 97]); }
  const per = Math.ceil(n / SLICES);
  let ctx = 0, eligible = 0, gated = 0, defects = 0;
  const dig = createHash("sha256");
  for (let s = 0; s < SLICES; s++) {
    const chunk = recs.slice(s * per, (s + 1) * per);
    const card = CARD + `slice=${s}/${SLICES} range=${s * per}-${s * per + chunk.length}`;
    ctx += Buffer.byteLength(card);
    for (const [i, a, b] of chunk) {
      if (a % 13 === 0) defects++;
      if (b % 17 === 0) gated++;
      else if (a % 13 !== 0) eligible++;
      dig.update(`${i}:${a}:${b};`);
    }
  }
  console.log(JSON.stringify({ path: "mute-current-slice", n, slices: SLICES,
    context_bytes: ctx, eligible, gated, defects, digest: dig.digest("hex") }));
}

if (mode === "ping") console.log("ready");
else if (mode === "task") task(parseInt(process.argv[3]));
else if (mode === "echo-server") {
  const srv = net.createServer(c => { c.setNoDelay(true); c.pipe(c); });
  srv.listen(0, "127.0.0.1", () => fs.writeFileSync(process.argv[3], String(srv.address().port)));
} else if (mode === "echo-client") {
  const port = +process.argv[3], size = +process.argv[4], count = +process.argv[5];
  const payload = Buffer.alloc(size, 120);
  const sock = net.createConnection(port, "127.0.0.1"); sock.setNoDelay(true);
  const rtts = []; let sent = 0, got = 0, start = 0, t0 = 0;
  sock.on("connect", () => { t0 = performance.now(); start = t0; sock.write(payload); sent = 1; });
  sock.on("data", d => {
    got += d.length;
    if (got >= size) {
      rtts.push(performance.now() - start); got = 0;
      if (sent >= count) {
        const total = (performance.now() - t0) / 1000;
        rtts.sort((a, b) => a - b);
        console.log(JSON.stringify({ size, count, total_s: total,
          mb_per_s: size * count * 2 / total / 1e6,
          rtt_ms_median: rtts[Math.floor(rtts.length / 2)],
          rtt_ms_p95: rtts[Math.min(rtts.length - 1, Math.floor(rtts.length * 0.95))] }));
        sock.end(); process.exit(0);
      }
      start = performance.now(); sock.write(payload); sent++;
    }
  });
}
