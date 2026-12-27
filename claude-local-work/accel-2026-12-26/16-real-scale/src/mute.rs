// Mute current architecture, local slice: compact reference cards, content
// cache, dynamic worker pool (cap 8 here for parity), safety gates counted
// never executed. Deterministic synthetic-but-realistic task payloads:
// each record carries text-word indices that are normalized/checksummed,
// numeric fields that are filtered/scored/ranked. No network/accounts.
use std::collections::HashMap;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Instant;

const TYPES: usize = 20;

#[derive(Clone)]
struct Core {
    eligible: u64,
    gated: u64,
    defects: u64,
    sum: i64,
    top: [i64; 3],
    work: u64,
}

fn seed_of(i: usize) -> usize {
    // 20% of tasks repeat an earlier identical input (same type): cache test.
    let mut i = i;
    while i >= 20 && i % 5 == 4 { i -= 20; }
    i
}

fn process(seed: usize, records: usize) -> Core {
    let mode = (seed % TYPES) as i64;
    let mut s: u32 = (20261226u32).wrapping_add((seed as u32).wrapping_mul(1000003));
    let mut next = move || {
        s = s.wrapping_mul(1664525).wrapping_add(1013904223);
        s
    };
    let (mut eligible, mut gated, mut defects) = (0u64, 0u64, 0u64);
    let mut sum: i64 = 0;
    let mut work: u64 = 0;
    let mut cand: Vec<(i64, i64)> = Vec::new();
    for r in 0..records {
        let a = next();
        let b = next();
        let x = (a % 10000) as i64;
        let y = ((a >> 8) % 1000) as i64;
        let z = ((a >> 16) % 12) as i64;
        let w = (b % 100) as i64;
        let f = (b >> 8) % 64;
        // Text payload: 6 word indices, normalized (fold variants) + checksum.
        let mut h: u64 = ((r as u64 + 1).wrapping_mul(2654435761))
            ^ ((x as u64) << 7) ^ (y as u64) ^ ((w as u64) << 17);
        for k in 0..6u64 {
            let word = ((a >> (k * 4)) & 0xF) as u64 + ((b >> (k * 3)) & 0x7) as u64 * 16;
            let folded = word % 97; // dialect/variant folding table size
            h ^= folded.wrapping_add(k * 40503);
            h = h.wrapping_mul(2862933555777941757);
            h ^= h >> 23;
        }
        work ^= h;
        if f & 2 != 0 { gated += 1; }       // pay/publish/send gate: blocked
        if f & 4 != 0 { defects += 1; }
        if f & 1 != 0 { continue; }
        if (mode == 4 || mode == 5 || mode == 9) && (f & 2 != 0) { continue; }
        let sc = w * 10 - y / 2 + z * 7 + mode * 3 + if f & 32 != 0 { 250 } else { 0 } - x / 20;
        eligible += 1;
        sum += sc;
        cand.push((sc, r as i64));
    }
    cand.sort_by(|p, q| q.0.cmp(&p.0).then(p.1.cmp(&q.1)));
    let mut top = [-1i64; 3];
    for (idx, c) in cand.iter().take(3).enumerate() { top[idx] = c.1; }
    Core { eligible, gated, defects, sum, top, work }
}

// SHA-256 (FIPS 180-4), compact implementation for evidence digest.
fn sha256(data: &[u8]) -> String {
    const K: [u32; 64] = [
        0x428a2f98,0x71374491,0xb5c0fbcf,0xe9b5dba5,0x3956c25b,0x59f111f1,0x923f82a4,0xab1c5ed5,
        0xd807aa98,0x12835b01,0x243185be,0x550c7dc3,0x72be5d74,0x80deb1fe,0x9bdc06a7,0xc19bf174,
        0xe49b69c1,0xefbe4786,0x0fc19dc6,0x240ca1cc,0x2de92c6f,0x4a7484aa,0x5cb0a9dc,0x76f988da,
        0x983e5152,0xa831c66d,0xb00327c8,0xbf597fc7,0xc6e00bf3,0xd5a79147,0x06ca6351,0x14292967,
        0x27b70a85,0x2e1b2138,0x4d2c6dfc,0x53380d13,0x650a7354,0x766a0abb,0x81c2c92e,0x92722c85,
        0xa2bfe8a1,0xa81a664b,0xc24b8b70,0xc76c51a3,0xd192e819,0xd6990624,0xf40e3585,0x106aa070,
        0x19a4c116,0x1e376c08,0x2748774c,0x34b0bcb5,0x391c0cb3,0x4ed8aa4a,0x5b9cca4f,0x682e6ff3,
        0x748f82ee,0x78a5636f,0x84c87814,0x8cc70208,0x90befffa,0xa4506ceb,0xbef9a3f7,0xc67178f2];
    let mut h: [u32; 8] = [0x6a09e667,0xbb67ae85,0x3c6ef372,0xa54ff53a,0x510e527f,0x9b05688c,0x1f83d9ab,0x5be0cd19];
    let mut msg = data.to_vec();
    let bitlen = (data.len() as u64) * 8;
    msg.push(0x80);
    while msg.len() % 64 != 56 { msg.push(0); }
    msg.extend_from_slice(&bitlen.to_be_bytes());
    for chunk in msg.chunks(64) {
        let mut w = [0u32; 64];
        for i in 0..16 {
            w[i] = u32::from_be_bytes([chunk[i*4], chunk[i*4+1], chunk[i*4+2], chunk[i*4+3]]);
        }
        for i in 16..64 {
            let s0 = w[i-15].rotate_right(7) ^ w[i-15].rotate_right(18) ^ (w[i-15] >> 3);
            let s1 = w[i-2].rotate_right(17) ^ w[i-2].rotate_right(19) ^ (w[i-2] >> 10);
            w[i] = w[i-16].wrapping_add(s0).wrapping_add(w[i-7]).wrapping_add(s1);
        }
        let (mut a, mut b, mut c, mut d, mut e, mut f, mut g, mut hh) =
            (h[0], h[1], h[2], h[3], h[4], h[5], h[6], h[7]);
        for i in 0..64 {
            let s1 = e.rotate_right(6) ^ e.rotate_right(11) ^ e.rotate_right(25);
            let ch = (e & f) ^ ((!e) & g);
            let t1 = hh.wrapping_add(s1).wrapping_add(ch).wrapping_add(K[i]).wrapping_add(w[i]);
            let s0 = a.rotate_right(2) ^ a.rotate_right(13) ^ a.rotate_right(22);
            let maj = (a & b) ^ (a & c) ^ (b & c);
            let t2 = s0.wrapping_add(maj);
            hh = g; g = f; f = e; e = d.wrapping_add(t1);
            d = c; c = b; b = a; a = t1.wrapping_add(t2);
        }
        h[0]=h[0].wrapping_add(a); h[1]=h[1].wrapping_add(b);
        h[2]=h[2].wrapping_add(c); h[3]=h[3].wrapping_add(d);
        h[4]=h[4].wrapping_add(e); h[5]=h[5].wrapping_add(f);
        h[6]=h[6].wrapping_add(g); h[7]=h[7].wrapping_add(hh);
    }
    h.iter().map(|v| format!("{:08x}", v)).collect()
}

fn rss_kb() -> u64 {
    if let Ok(s) = std::fs::read_to_string("/proc/self/status") {
        for line in s.lines() {
            if line.starts_with("VmHWM:") {
                return line.split_whitespace().nth(1)
                    .and_then(|v| v.parse().ok()).unwrap_or(0);
            }
        }
    }
    0
}

fn cpu_s() -> f64 {
    if let Ok(s) = std::fs::read_to_string("/proc/self/stat") {
        let parts: Vec<&str> = s.split_whitespace().collect();
        if parts.len() > 15 {
            let u: f64 = parts[13].parse().unwrap_or(0.0);
            let st: f64 = parts[14].parse().unwrap_or(0.0);
            return (u + st) / 100.0;
        }
    }
    0.0
}

fn main() {
    let args: Vec<String> = std::env::args().collect();
    let tasks: usize = args[1].parse().unwrap();
    let records: usize = args[2].parse().unwrap();
    let t0 = Instant::now();
    // Intake dedupe: identical inputs are collapsed before dispatch, so
    // the cache cannot lose a race; workers only compute unique seeds.
    let mut unique: Vec<usize> = Vec::new();
    let mut seen = std::collections::HashSet::new();
    for i in 0..tasks {
        let seed = seed_of(i);
        if seen.insert(seed) { unique.push(seed); }
    }
    let cache_hits = tasks - unique.len();
    let unique = Arc::new(unique);
    let counter = Arc::new(AtomicUsize::new(0));
    let cache: Arc<Mutex<HashMap<usize, Core>>> = Arc::new(Mutex::new(HashMap::new()));
    let context = Arc::new(AtomicUsize::new(0));
    for i in 0..tasks {
        // Compact reference card per task: ids/codes only, evidence by ref.
        let card = format!("t{}|m{}|r{}|g0|e1", i, i % TYPES, records);
        context.fetch_add(card.len(), Ordering::Relaxed);
    }
    let workers = 8usize.min(unique.len().max(1));
    let mut handles = Vec::new();
    for _ in 0..workers {
        let (counter, cache, unique) =
            (counter.clone(), cache.clone(), unique.clone());
        handles.push(std::thread::spawn(move || loop {
            let idx = counter.fetch_add(1, Ordering::Relaxed);
            if idx >= unique.len() { break; }
            let seed = unique[idx];
            let core = process(seed, records);
            cache.lock().unwrap().insert(seed, core);
        }));
    }
    for h in handles { h.join().unwrap(); }
    let cache = cache.lock().unwrap();
    let mut buf = String::new();
    let mut out_bytes = 0usize;
    for i in 0..tasks {
        let core = &cache[&seed_of(i)];
        let top: Vec<String> = core.top.iter()
            .filter(|v| **v >= 0).map(|v| v.to_string()).collect();
        let line = format!("{}|{}|{}|{}|{}|{}|{}|{}|0|0|0|0|0",
            i, i % TYPES, core.eligible, core.gated, core.defects,
            core.sum, top.join(","), core.work);
        out_bytes += line.len() + 1;
        buf.push_str(&line);
        buf.push('\n');
    }
    let wall = t0.elapsed().as_secs_f64();
    println!("{{\"path\":\"mute\",\"tasks\":{},\"records\":{},\"digest\":\"{}\",\"wall_s\":{},\"cpu_s\":{},\"rss_kb\":{},\"context_bytes\":{},\"output_bytes\":{},\"slices\":{},\"workers_cap\":8,\"cache_hits\":{},\"booked\":0,\"paid\":0,\"published\":0,\"leaked\":0,\"submitted\":0}}",
        tasks, tasks * records, sha256(buf.as_bytes()), wall, cpu_s(), rss_kb(),
        context.load(Ordering::Relaxed), out_bytes, tasks * 2,
        cache_hits);
}
