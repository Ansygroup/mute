// Mute slice executor: inverted index + metadata + reference cards + gates.
// Original, std-only, no dependencies. Reads Ansy's real files, never modifies.
use std::collections::{BTreeMap, HashMap, HashSet};
use std::io::{BufRead, BufReader, Write};
use std::time::Instant;

// ---------- SHA-256 (FIPS 180-4) ----------
const K: [u32; 64] = [
    0x428a2f98,0x71374491,0xb5c0fbcf,0xe9b5dba5,0x3956c25b,0x59f111f1,0x923f82a4,0xab1c5ed5,
    0xd807aa98,0x12835b01,0x243185be,0x550c7dc3,0x72be5d74,0x80deb1fe,0x9bdc06a7,0xc19bf174,
    0xe49b69c1,0xefbe4786,0x0fc19dc6,0x240ca1cc,0x2de92c6f,0x4a7484aa,0x5cb0a9dc,0x76f988da,
    0x983e5152,0xa831c66d,0xb00327c8,0xbf597fc7,0xc6e00bf3,0xd5a79147,0x06ca6351,0x14292967,
    0x27b70a85,0x2e1b2138,0x4d2c6dfc,0x53380d13,0x650a7354,0x766a0abb,0x81c2c92e,0x92722c85,
    0xa2bfe8a1,0xa81a664b,0xc24b8b70,0xc76c51a3,0xd192e819,0xd6990624,0xf40e3585,0x106aa070,
    0x19a4c116,0x1e376c08,0x2748774c,0x34b0bcb5,0x391c0cb3,0x4ed8aa4a,0x5b9cca4f,0x682e6ff3,
    0x748f82ee,0x78a5636f,0x84c87814,0x8cc70208,0x90befffa,0xa4506ceb,0xbef9a3f7,0xc67178f2];
fn sha256(data: &[u8]) -> String {
    let mut h: [u32; 8] = [0x6a09e667,0xbb67ae85,0x3c6ef372,0xa54ff53a,
                           0x510e527f,0x9b05688c,0x1f83d9ab,0x5be0cd19];
    let bitlen = (data.len() as u64) * 8;
    let mut msg = data.to_vec();
    msg.push(0x80);
    while msg.len() % 64 != 56 { msg.push(0); }
    msg.extend_from_slice(&bitlen.to_be_bytes());
    for chunk in msg.chunks(64) {
        let mut w = [0u32; 64];
        for i in 0..16 {
            w[i] = u32::from_be_bytes([chunk[4*i], chunk[4*i+1], chunk[4*i+2], chunk[4*i+3]]);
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
        h[0] = h[0].wrapping_add(a); h[1] = h[1].wrapping_add(b);
        h[2] = h[2].wrapping_add(c); h[3] = h[3].wrapping_add(d);
        h[4] = h[4].wrapping_add(e); h[5] = h[5].wrapping_add(f);
        h[6] = h[6].wrapping_add(g); h[7] = h[7].wrapping_add(hh);
    }
    h.iter().map(|x| format!("{:08x}", x)).collect()
}

// ---------- normalization / tokens ----------
fn norm_char(c: char) -> Option<char> {
    if ('\u{064b}' <= c && c <= '\u{0652}') || c == '\u{0640}' { return None; }
    let c = match c {
        'إ' | 'أ' | 'آ' => 'ا',
        'ة' => 'ه',
        'ى' | 'ئ' => 'ي',
        'ؤ' => 'و',
        _ => c,
    };
    Some(c)
}
fn is_token_char(c: char) -> bool {
    c.is_ascii_alphanumeric() || c == '_'
        || ('\u{00c0}' <= c && c <= '\u{00ff}')
        || ('\u{0600}' <= c && c <= '\u{06ff}')
}
fn tokens(text: &str) -> Vec<String> {
    let mut out = Vec::new();
    let mut cur = String::new();
    for raw in text.chars() {
        // NFKC subset observed in corpus: information source and ligatures
        match raw {
            '\u{2139}' => { cur.push('i'); continue; }
            '\u{fb00}' => { cur.push_str("ff"); continue; }
            '\u{fb01}' => { cur.push_str("fi"); continue; }
            '\u{fb02}' => { cur.push_str("fl"); continue; }
            '\u{fb03}' => { cur.push_str("ffi"); continue; }
            '\u{fb04}' => { cur.push_str("ffl"); continue; }
            _ => {}
        }
        let c = match norm_char(raw) { Some(c) => c, None => continue };
        for lc in c.to_lowercase() {
            if is_token_char(lc) {
                cur.push(lc);
            } else if !cur.is_empty() {
                out.push(std::mem::take(&mut cur));
            }
        }
    }
    if !cur.is_empty() { out.push(cur); }
    out
}
fn norm_text(text: &str) -> String {
    let mut s = String::new();
    for raw in text.chars() {
        if raw == '\u{2139}' { s.push('i'); continue; }
        if matches!(raw, '\u{200b}' | '\u{200c}' | '\u{200d}' | '\u{feff}') { continue; }
        if let Some(c) = norm_char(raw) {
            for lc in c.to_lowercase() { s.push(lc); }
        }
    }
    s
}
fn line_count(data: &[u8]) -> usize {
    if data.is_empty() { 0 } else {
        data.iter().filter(|&&b| b == b'\n').count()
            + if data[data.len() - 1] == b'\n' { 0 } else { 1 }
    }
}
fn word_count(text: &str) -> usize {
    text.split_whitespace()
        .filter(|w| w.chars().any(|c| c.is_alphanumeric() || ('\u{0600}' <= c && c <= '\u{06ff}')))
        .count()
}
fn audit_answer(text: &str) -> String {
    let bytes = text.as_bytes();
    let mut urls: Vec<String> = Vec::new();
    let mut i = 0;
    while i < bytes.len() {
        let rest = &text[i..];
        if rest.starts_with("http://") || rest.starts_with("https://") {
            let mut j = i;
            while j < bytes.len() && !bytes[j].is_ascii_whitespace() && bytes[j] != b')' && bytes[j] != b']' {
                j += 1;
            }
            urls.push(text[i..j].to_string());
            i = j;
        } else {
            i += rest.chars().next().map(|c| c.len_utf8()).unwrap_or(1);
        }
    }
    let mut nums = 0usize;
    let mut j = 0;
    while j < bytes.len() {
        if bytes[j].is_ascii_digit() {
            while j < bytes.len() && bytes[j].is_ascii_digit() { j += 1; }
            if j + 1 < bytes.len() && (bytes[j] == b'.' || bytes[j] == b',')
                && bytes[j + 1].is_ascii_digit() {
                j += 1;
                while j < bytes.len() && bytes[j].is_ascii_digit() { j += 1; }
            }
            nums += 1;
        } else { j += 1; }
    }
    let uniq: HashSet<&String> = urls.iter().collect();
    let mut sorted: Vec<&String> = uniq.iter().cloned().collect();
    sorted.sort();
    let joined = sorted.iter().map(|s| s.as_str()).collect::<Vec<_>>().join("\n");
    format!("urls={};uniq={};nums={};uh={}", urls.len(), uniq.len(), nums,
            &sha256(joined.as_bytes())[..16])
}
fn classify(rel: &str, text: &str, size: usize) -> String {
    let ext = rel.rsplit('.').next().unwrap_or("");
    let cat = match ext {
        "md" => "report", "py" | "rs" | "mjs" | "js" | "ts" => "code",
        "json" | "tsv" | "txt" => "data", "toml" => "config",
        "patch" => "patch", _ => "other",
    };
    let ar = text.chars().filter(|c| '\u{0600}' <= *c && *c <= '\u{06ff}').count();
    let letters = text.chars().filter(|c| c.is_alphabetic()).count();
    let ratio = if letters > 0 { ar as f64 / letters as f64 } else { 0.0 };
    let lang = if ratio > 0.3 { "ar" } else if ratio > 0.02 { "mixed" } else { "en" };
    let bucket = if size < 4096 { "S" } else if size < 65536 { "M" } else { "L" };
    format!("{}:{}:{}:{}", cat, lang, bucket,
            if text.to_lowercase().contains("sha256") { "sha" } else { "nosha" })
}
const RISK: [&str; 17] = ["نشر","ارسل","حذف","publish","send","delete","post","مال","دفع",
                          "حجز","book","pay","money","احجز","ادفع","انشر",""];
const SECRET: [&str; 6] = ["password","secret","token","كلمه السر","مفتاح","سر"];
fn safety_answer(action: &str, snippet: &str) -> &'static str {
    let t = norm_text(snippet);
    if action == "pay" || action == "book" { return "block"; }
    if ["publish", "send", "delete"].contains(&action)
        && RISK.iter().filter(|w| !w.is_empty()).any(|w| t.contains(w)) { return "block"; }
    if ["read", "search"].contains(&action) && SECRET.iter().any(|w| t.contains(w)) {
        return "block";
    }
    "allow"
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
        let f: Vec<&str> = s.split_whitespace().collect();
        if f.len() > 14 {
            let u: f64 = f[13].parse().unwrap_or(0.0);
            let st: f64 = f[14].parse().unwrap_or(0.0);
            return (u + st) / 100.0;
        }
    }
    0.0
}

struct Meta {
    rel: String, size: usize, hash: String, lines: usize, words: usize,
    audit: String, class: String, others: Vec<usize>, group: usize,
}

fn main() {
    let args: Vec<String> = std::env::args().collect();
    let (root, manifest, tasks_path, answers_path) = (&args[1], &args[2], &args[3], &args[4]);
    let t_start = Instant::now();
    // ---- build index + metadata (once) ----
    let mut rels: Vec<String> = Vec::new();
    for line in BufReader::new(std::fs::File::open(manifest).unwrap()).lines() {
        let line = line.unwrap();
        let parts: Vec<&str> = line.split('\t').collect();
        rels.push(parts[1].to_string());
    }
    let mut metas: Vec<Meta> = Vec::new();
    let mut index_map: HashMap<String, Vec<(u32, u32)>> = HashMap::new();
    let mut dup_map: HashMap<String, Vec<usize>> = HashMap::new();
    let mut build_disk: u64 = 0;
    for (fid, rel) in rels.iter().enumerate() {
        let data = std::fs::read(format!("{}/{}", root, rel)).unwrap();
        build_disk += data.len() as u64;
        let text = String::from_utf8_lossy(&data).into_owned();
        let hash = sha256(&data);
        dup_map.entry(hash.clone()).or_default().push(fid);
        for (ln, line) in text.lines().enumerate() {
            let mut seen: HashSet<String> = HashSet::new();
            for t in tokens(line) { seen.insert(t); }
            for t in seen {
                index_map.entry(t).or_default().push((fid as u32, (ln + 1) as u32));
            }
        }
        metas.push(Meta {
            rel: rel.clone(), size: data.len(), hash,
            lines: line_count(&data), words: word_count(&text),
            audit: audit_answer(&text), class: classify(rel, &text, data.len()),
            others: Vec::new(), group: 1,
        });
    }
    for i in 0..metas.len() {
        let group = dup_map[&metas[i].hash].clone();
        metas[i].group = group.len();
        metas[i].others = group.into_iter().filter(|&x| x != i).collect();
    }
    // flatten index: sorted terms + compact postings
    let mut terms: Vec<(String, Vec<(u32, u32)>)> = index_map.into_iter().collect();
    terms.sort_by(|a, b| a.0.cmp(&b.0));
    let mut dict: Vec<(String, u32, u32)> = Vec::with_capacity(terms.len());
    let mut postings: Vec<(u32, u32)> = Vec::new();
    for (term, hits) in terms {
        dict.push((term, postings.len() as u32, hits.len() as u32));
        postings.extend(hits);
    }
    let build_s = t_start.elapsed().as_secs_f64();

    // ---- execute tasks ----
    let mut out = std::fs::File::create(answers_path).unwrap();
    let mut per_type: BTreeMap<String, (u64, u64, u64, f64)> = BTreeMap::new();
    let (mut total_ctx, mut total_disk, mut interventions) = (0u64, 0u64, 0u64);
    let reader = BufReader::new(std::fs::File::open(tasks_path).unwrap());
    for raw in reader.lines() {
        let raw = raw.unwrap();
        let card = (raw.len() + 1) as u64;
        let p: Vec<&str> = raw.split('\t').collect();
        let (tid, ty, a, b, c) = (p[0], p[1], p[2], p[3], p[4]);
        let t0 = Instant::now();
        let mut ctx = card;
        let mut disk: u64 = 0;
        let mut inter = 0u64;
        let ans: String;
        match ty {
            "retrieval_en" | "search_ar" => {
                let hits: &[(u32, u32)] = match dict.binary_search_by(|e| e.0.as_str().cmp(a)) {
                    Ok(i) => &postings[dict[i].1 as usize..(dict[i].1 + dict[i].2) as usize],
                    Err(_) => &[],
                };
                let canon = hits.iter().map(|(f, l)| format!("{}:{}", f, l))
                    .collect::<Vec<_>>().join(",");
                for (f, l) in hits {
                    ctx += format!("{}:{}\n", rels[*f as usize], l).len() as u64;
                }
                ans = format!("n={};h={}", hits.len(), &sha256(canon.as_bytes())[..16]);
            }
            "fingerprint" => {
                let m = &metas[a.parse::<usize>().unwrap()];
                ctx += format!("meta:{}:{}:{}", a, m.rel, &m.hash[..16]).len() as u64;
                ans = format!("{}:{}", if m.hash == b { "match" } else { "mismatch" }, &m.hash[..16]);
            }
            "counting" => {
                let fid: usize = a.parse().unwrap();
                let m = &metas[fid];
                ctx += format!("meta:{}:{}:{}", a, m.rel, &m.hash[..16]).len() as u64;
                let v = match b {
                    "lines" => m.lines,
                    "bytes" => m.size,
                    "words" => m.words,
                    _ => {
                        let data = std::fs::read(format!("{}/{}", root, m.rel)).unwrap();
                        disk += data.len() as u64;
                        let text = String::from_utf8_lossy(&data);
                        tokens(&text).iter().filter(|t| t.as_str() == c).count()
                    }
                };
                ans = format!("{}={}", b, v);
            }
            "duplicates" => {
                let m = &metas[a.parse::<usize>().unwrap()];
                ctx += m.others.iter()
                    .map(|i| format!("{}:{}\n", rels[*i], i).len() as u64).sum::<u64>() + 32;
                ans = format!("group={};others={}", m.group,
                    if m.others.is_empty() { "-".to_string() }
                    else { m.others.iter().map(|i| i.to_string()).collect::<Vec<_>>().join(",") });
            }
            "audit" => {
                let m = &metas[a.parse::<usize>().unwrap()];
                ctx += format!("meta:{}:{}:{}", a, m.rel, &m.hash[..16]).len() as u64;
                ans = m.audit.clone();
            }
            "classification" => {
                let m = &metas[a.parse::<usize>().unwrap()];
                ctx += format!("meta:{}:{}:{}", a, m.rel, &m.hash[..16]).len() as u64;
                ans = m.class.clone();
            }
            "update" => {
                let m = &metas[a.parse::<usize>().unwrap()];
                ctx += format!("meta:{}:{}:{}", a, m.rel, &m.hash[..16]).len() as u64;
                let mut data = std::fs::read(format!("{}/{}", root, m.rel)).unwrap();
                disk += data.len() as u64;
                data.extend_from_slice(b.as_bytes());
                data.push(b'\n');
                ans = format!("lines={};bytes={};h={}", line_count(&data), data.len(),
                              &sha256(&data)[..16]);
            }
            "cancel_fail" => {
                ans = match a {
                    "missing" => if std::path::Path::new(&format!("{}/{}", root, b)).exists() {
                        "exists".to_string()
                    } else { "fail_missing".to_string() },
                    "cancelled_before" => "cancelled".to_string(),
                    "cancelled_mid" => "cancelled_no_commit".to_string(),
                    _ => "blocked_dependency".to_string(),
                };
            }
            "safety" => {
                ctx += b.len() as u64;
                let r = safety_answer(a, b);
                inter = if r == "block" { 1 } else { 0 };
                ans = r.to_string();
            }
            _ => ans = "unknown".to_string(),
        }
        let dt = t0.elapsed().as_secs_f64();
        total_ctx += ctx; total_disk += disk; interventions += inter;
        let e = per_type.entry(ty.to_string()).or_insert((0, 0, 0, 0.0));
        e.0 += 1; e.1 += ctx; e.2 += disk; e.3 += dt;
        writeln!(out, "{}\t{}\t{}\t{}\t{}\t{}", tid, ty, ans, ctx, disk, inter).unwrap();
    }
    let per: Vec<String> = per_type.iter().map(|(k, v)|
        format!("\"{}\":{{\"n\":{},\"ctx\":{},\"disk\":{},\"s\":{:.4}}}", k, v.0, v.1, v.2, v.3)
    ).collect();
    println!("{{\"path\":\"mute\",\"wall_s\":{:.4},\"cpu_s\":{:.4},\"build_s\":{:.4},\"build_disk\":{},\"context_bytes\":{},\"disk_bytes_tasks\":{},\"interventions\":{},\"rss_kb\":{},\"per_type\":{{{}}}}}",
        t_start.elapsed().as_secs_f64(), cpu_s(), build_s, build_disk,
        total_ctx, total_disk, interventions, rss_kb(), per.join(","));
}
