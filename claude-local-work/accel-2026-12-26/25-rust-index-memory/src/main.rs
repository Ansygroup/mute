// mute-index: original compact on-disk inverted index, std-only, no dependencies.
// Idea: dictionary + delta-varint postings live on disk; a query process seeks
// and reads only the dictionary probes and posting lists it needs, so query
// RSS stays flat as the corpus grows. Tokenization mirrors the Python bench
// in 21-long-context-real (Arabic normalization, same token character ranges).
use std::collections::{HashMap, HashSet};
use std::fs::File;
use std::io::{self, Read, Write};
use std::os::unix::fs::FileExt;
use std::path::{Path, PathBuf};
use std::time::Instant;

const MAGIC: &[u8; 8] = b"MUTEIDX1";
const HEADER_LEN: u64 = 64;

// ---------- tokenization (mirror of bench.py tokens()) ----------
fn normalize_char(c: char, out: &mut String) {
    // Small NFKC subset observed in the corpus / common forms. std has no NFKC.
    match c {
        '\u{2139}' => out.push('i'),                 // ℹ -> i
        '\u{2026}' => out.push_str("..."),           // …
        '\u{00b5}' => out.push('\u{03bc}'),          // µ -> μ
        '\u{fb00}' => out.push_str("ff"),
        '\u{fb01}' => out.push_str("fi"),
        '\u{fb02}' => out.push_str("fl"),
        '\u{fb03}' => out.push_str("ffi"),
        '\u{fb04}' => out.push_str("ffl"),
        '⁰' => out.push('0'), '¹' => out.push('1'), '²' => out.push('2'),
        '³' => out.push('3'), '⁴' => out.push('4'), '⁵' => out.push('5'),
        '⁶' => out.push('6'), '⁷' => out.push('7'), '⁸' => out.push('8'),
        '⁹' => out.push('9'),
        '\u{ff01}'..='\u{ff5e}' => {
            let a = char::from_u32(c as u32 - 0xfee0).unwrap();
            for lc in a.to_lowercase() { out.push(lc); }
        }
        _ => {
            for lc in c.to_lowercase() {
                match lc {
                    '\u{064b}'..='\u{0652}' | '\u{0640}' => {} // diacritics, tatweel
                    'إ' | 'أ' | 'آ' => out.push('ا'),
                    'ة' => out.push('ه'),
                    'ى' => out.push('ي'),
                    'ؤ' => out.push('و'),
                    'ئ' => out.push('ي'),
                    _ => out.push(lc),
                }
            }
        }
    }
}

fn is_token_char(c: char) -> bool {
    c.is_ascii_alphanumeric()
        || c == '_'
        || ('\u{00c0}'..='\u{00ff}').contains(&c)
        || ('\u{0600}'..='\u{06ff}').contains(&c)
}

fn tokens(text: &str) -> Vec<String> {
    let mut norm = String::with_capacity(text.len());
    for c in text.chars() { normalize_char(c, &mut norm); }
    // NFKC canonical reordering observed in corpus: U+0670 (ccc=35) sorts
    // before U+065F (ccc=220).
    if norm.contains("\u{065f}\u{0670}") {
        norm = norm.replace("\u{065f}\u{0670}", "\u{0670}\u{065f}");
    }
    let mut out = Vec::new();
    let mut cur = String::new();
    for c in norm.chars() {
        if is_token_char(c) {
            cur.push(c);
        } else if !cur.is_empty() {
            out.push(std::mem::take(&mut cur));
        }
    }
    if !cur.is_empty() { out.push(cur); }
    out
}

// ---------- varint ----------
fn put_varint(buf: &mut Vec<u8>, mut v: u64) {
    loop {
        let b = (v & 0x7f) as u8;
        v >>= 7;
        if v == 0 { buf.push(b); break; }
        buf.push(b | 0x80);
    }
}
fn get_varint(buf: &[u8], pos: &mut usize) -> Option<u64> {
    let mut v: u64 = 0;
    let mut shift = 0;
    loop {
        let b = *buf.get(*pos)?;
        *pos += 1;
        v |= ((b & 0x7f) as u64) << shift;
        if b & 0x80 == 0 { return Some(v); }
        shift += 7;
        if shift > 63 { return None; }
    }
}

fn vmhwm_kb() -> u64 {
    if let Ok(s) = std::fs::read_to_string("/proc/self/status") {
        for line in s.lines() {
            if let Some(rest) = line.strip_prefix("VmHWM:") {
                if let Some(n) = rest.split_whitespace().next() {
                    return n.parse().unwrap_or(0);
                }
            }
        }
    }
    0
}

// ---------- build ----------
fn build(root: &Path, files: &[String], repeat: u32, out_path: &Path) -> io::Result<()> {
    let t0 = Instant::now();
    let mut index: HashMap<String, Vec<(u32, u32)>> = HashMap::new();
    let nfiles = files.len() as u32 * repeat;
    for r in 0..repeat {
        for (i, rel) in files.iter().enumerate() {
            let fid = r * files.len() as u32 + i as u32;
            let data = std::fs::read(root.join(rel))?;
            let text = String::from_utf8_lossy(&data);
            for (ln, line) in text.lines().enumerate() {
                let toks = tokens(line);
                let uniq: HashSet<&str> = toks.iter().map(|s| s.as_str()).collect();
                for t in uniq {
                    index.entry(t.to_string()).or_default().push((fid, ln as u32 + 1));
                }
            }
        }
    }
    let mut terms: Vec<(&String, &Vec<(u32, u32)>)> = index.iter().collect();
    terms.sort_by(|a, b| a.0.cmp(b.0));
    let postings_total: u64 = terms.iter().map(|(_, v)| v.len() as u64).sum();

    // file table (repeated paths stored once per doc id, as in a real corpus)
    let mut files_buf = Vec::new();
    for _ in 0..repeat {
        for rel in files {
            put_varint(&mut files_buf, rel.len() as u64);
            files_buf.extend_from_slice(rel.as_bytes());
        }
    }
    // postings + dictionary
    let mut postings_buf = Vec::new();
    let mut dict_buf = Vec::new();
    let mut dict_offsets: Vec<u32> = Vec::with_capacity(terms.len());
    for (term, posts) in &terms {
        let start = postings_buf.len();
        let (mut pf, mut pl) = (0u32, 0u32);
        for &(fid, line) in posts.iter() {
            let df = fid - pf;
            put_varint(&mut postings_buf, df as u64);
            if df == 0 {
                put_varint(&mut postings_buf, (line - pl) as u64);
            } else {
                put_varint(&mut postings_buf, line as u64);
            }
            pf = fid; pl = line;
        }
        dict_offsets.push(dict_buf.len() as u32);
        put_varint(&mut dict_buf, term.len() as u64);
        dict_buf.extend_from_slice(term.as_bytes());
        put_varint(&mut dict_buf, start as u64);
        put_varint(&mut dict_buf, posts.len() as u64);
        put_varint(&mut dict_buf, (postings_buf.len() - start) as u64);
    }
    let files_off = HEADER_LEN;
    let dict_offsets_off = files_off + files_buf.len() as u64;
    let dict_off = dict_offsets_off + (dict_offsets.len() as u64) * 4;
    let postings_off = dict_off + dict_buf.len() as u64;

    let mut header = Vec::with_capacity(HEADER_LEN as usize);
    header.extend_from_slice(MAGIC);
    header.extend_from_slice(&1u32.to_le_bytes());            // version
    header.extend_from_slice(&nfiles.to_le_bytes());
    header.extend_from_slice(&(terms.len() as u32).to_le_bytes());
    header.extend_from_slice(&0u32.to_le_bytes());            // pad
    header.extend_from_slice(&postings_total.to_le_bytes());
    header.extend_from_slice(&files_off.to_le_bytes());
    header.extend_from_slice(&dict_offsets_off.to_le_bytes());
    header.extend_from_slice(&dict_off.to_le_bytes());
    header.extend_from_slice(&postings_off.to_le_bytes());
    assert_eq!(header.len() as u64, HEADER_LEN);

    let mut f = File::create(out_path)?;
    f.write_all(&header)?;
    f.write_all(&files_buf)?;
    for o in &dict_offsets { f.write_all(&o.to_le_bytes())?; }
    f.write_all(&dict_buf)?;
    f.write_all(&postings_buf)?;
    f.sync_all()?;
    let index_bytes = postings_off + postings_buf.len() as u64;
    println!("build_ms={:.3}", t0.elapsed().as_secs_f64() * 1000.0);
    println!("vmhwm_kb={}", vmhwm_kb());
    println!("files={} terms={} postings={} index_bytes={} files_bytes={} dict_bytes={} postings_bytes={}",
        nfiles, terms.len(), postings_total, index_bytes,
        files_buf.len(), dict_buf.len() + dict_offsets.len() * 4, postings_buf.len());
    Ok(())
}

// ---------- query (disk-resident: seek + read only what is needed) ----------
struct DiskIndex {
    f: File,
    nfiles: u32,
    nterms: u32,
    dict_offsets_off: u64,
    dict_off: u64,
    postings_off: u64,
    paths: Vec<String>,
    bytes_read: u64,
}
impl DiskIndex {
    fn read_at(&mut self, buf: &mut [u8], off: u64) -> io::Result<()> {
        self.f.read_exact_at(buf, off)?;
        self.bytes_read += buf.len() as u64;
        Ok(())
    }
    fn open(path: &Path) -> io::Result<DiskIndex> {
        let mut f = File::open(path)?;
        let mut header = [0u8; HEADER_LEN as usize];
        f.read_exact(&mut header)?;
        assert_eq!(&header[0..8], MAGIC, "bad magic");
        let u32at = |i: usize| u32::from_le_bytes(header[i..i + 4].try_into().unwrap());
        let u64at = |i: usize| u64::from_le_bytes(header[i..i + 8].try_into().unwrap());
        let nfiles = u32at(12);
        let nterms = u32at(16);
        let files_off = u64at(32);
        let dict_offsets_off = u64at(40);
        let dict_off = u64at(48);
        let postings_off = u64at(56);
        // file table is small; load it sequentially
        let mut idx = DiskIndex { f, nfiles, nterms, dict_offsets_off, dict_off,
            postings_off, paths: Vec::with_capacity(nfiles as usize), bytes_read: HEADER_LEN };
        let table_len = (dict_offsets_off - files_off) as usize;
        let mut buf = vec![0u8; table_len];
        idx.read_at(&mut buf, files_off)?;
        let mut pos = 0usize;
        for _ in 0..nfiles {
            let len = get_varint(&buf, &mut pos).unwrap() as usize;
            idx.paths.push(String::from_utf8_lossy(&buf[pos..pos + len]).into_owned());
            pos += len;
        }
        Ok(idx)
    }
    // returns (postings_offset, count, byte_len) for a term, via binary search on disk
    fn lookup(&mut self, term: &str) -> io::Result<Option<(u64, u64, u64)>> {
        let (mut lo, mut hi) = (0u32, self.nterms);
        while lo < hi {
            let mid = lo + (hi - lo) / 2;
            let mut ob = [0u8; 4];
            self.read_at(&mut ob, self.dict_offsets_off + mid as u64 * 4)?;
            let entry_off = self.dict_off + u32::from_le_bytes(ob) as u64;
            // read a chunk; extend if the entry is longer (rare long terms)
            let mut chunk = vec![0u8; 96];
            let n = self.f.read_at(&mut chunk, entry_off)?;
            chunk.truncate(n);
            self.bytes_read += n as u64;
            let mut pos = 0usize;
            let tlen = match get_varint(&chunk, &mut pos) { Some(v) => v as usize, None => return Ok(None) };
            if pos + tlen + 30 > chunk.len() {
                let need = pos + tlen + 30;
                let mut big = vec![0u8; need];
                self.read_at(&mut big, entry_off)?;
                chunk = big;
                pos = 0;
                let _ = get_varint(&chunk, &mut pos);
            }
            let found = &chunk[pos..pos + tlen];
            match found.cmp(term.as_bytes()) {
                std::cmp::Ordering::Equal => {
                    pos += tlen;
                    let off = get_varint(&chunk, &mut pos).unwrap();
                    let cnt = get_varint(&chunk, &mut pos).unwrap();
                    let blen = get_varint(&chunk, &mut pos).unwrap();
                    return Ok(Some((off, cnt, blen)));
                }
                std::cmp::Ordering::Less => lo = mid + 1,
                std::cmp::Ordering::Greater => hi = mid,
            }
        }
        Ok(None)
    }
    fn postings(&mut self, term: &str) -> io::Result<Vec<(u32, u32)>> {
        let Some((off, cnt, blen)) = self.lookup(term)? else { return Ok(Vec::new()) };
        let mut buf = vec![0u8; blen as usize];
        self.read_at(&mut buf, self.postings_off + off)?;
        let mut out = Vec::with_capacity(cnt as usize);
        let (mut pos, mut fid, mut line) = (0usize, 0u32, 0u32);
        for _ in 0..cnt {
            let df = get_varint(&buf, &mut pos).unwrap() as u32;
            let v = get_varint(&buf, &mut pos).unwrap() as u32;
            fid += df;
            line = if df == 0 { line + v } else { v };
            out.push((fid, line));
        }
        Ok(out)
    }
}

fn intersect(a: Vec<(u32, u32)>, b: &[(u32, u32)]) -> Vec<(u32, u32)> {
    let (mut i, mut j) = (0, 0);
    let mut out = Vec::new();
    while i < a.len() && j < b.len() {
        match a[i].cmp(&b[j]) {
            std::cmp::Ordering::Equal => { out.push(a[i]); i += 1; j += 1; }
            std::cmp::Ordering::Less => i += 1,
            std::cmp::Ordering::Greater => j += 1,
        }
    }
    out
}

fn query(index_path: &Path, queries: &[String], hits_out: &Path) -> io::Result<()> {
    let t0 = Instant::now();
    let mut idx = DiskIndex::open(index_path)?;
    let open_ms = t0.elapsed().as_secs_f64() * 1000.0;
    let tq = Instant::now();
    let mut out = String::new();
    let (mut hits_total, mut context_bytes) = (0u64, 0u64);
    for (qi, q) in queries.iter().enumerate() {
        let qt = tokens(q);
        if qt.is_empty() { continue; }
        let mut hits = idx.postings(&qt[0])?;
        for t in &qt[1..] {
            if hits.is_empty() { break; }
            let other = idx.postings(t)?;
            hits = intersect(hits, &other);
        }
        for (fid, line) in &hits {
            out.push_str(&format!("{}\t{}\t{}\n", qi, fid, line));
            context_bytes += (idx.paths[*fid as usize].len() + 1 + line.to_string().len() + 1) as u64;
        }
        hits_total += hits.len() as u64;
    }
    std::fs::write(hits_out, out)?;
    println!("open_ms={:.3}", open_ms);
    println!("query_ms={:.3}", tq.elapsed().as_secs_f64() * 1000.0);
    println!("total_ms={:.3}", t0.elapsed().as_secs_f64() * 1000.0);
    println!("vmhwm_kb={}", vmhwm_kb());
    println!("hits={} context_bytes={} bytes_read={}", hits_total, context_bytes, idx.bytes_read);
    Ok(())
}

fn main() -> io::Result<()> {
    let args: Vec<String> = std::env::args().collect();
    match args.get(1).map(|s| s.as_str()) {
        Some("build") => {
            // build <root> <files.txt> <index.bin> [repeat]
            let root = PathBuf::from(&args[2]);
            let files: Vec<String> = std::fs::read_to_string(&args[3])?
                .lines().filter(|l| !l.is_empty()).map(|l| l.to_string()).collect();
            let repeat: u32 = args.get(5).map(|s| s.parse().unwrap()).unwrap_or(1);
            build(&root, &files, repeat, Path::new(&args[4]))
        }
        Some("query") => {
            let queries: Vec<String> = std::fs::read_to_string(&args[3])?
                .lines().map(|l| l.to_string()).collect();
            query(Path::new(&args[2]), &queries, Path::new(&args[4]))
        }
        _ => {
            eprintln!("usage: mute-index build <root> <files.txt> <index.bin> [repeat] | query <index.bin> <queries.txt> <hits.txt>");
            std::process::exit(2);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn arabic_normalization() {
        assert_eq!(tokens("السياقاتُ الطويلة"), vec!["السياقات", "الطويله"]);
        assert_eq!(tokens("إسترجاع آمن"), vec!["استرجاع", "امن"]);
        assert_eq!(tokens("ذاكرةٌ أثقل"), vec!["ذاكره", "اثقل"]);
    }
    #[test]
    fn latin_and_ranges() {
        assert_eq!(tokens("Model_Usage CI"), vec!["model_usage", "ci"]);
        assert_eq!(tokens("ℹ tests"), vec!["i", "tests"]);
        assert_eq!(tokens("a/b"), vec!["a", "b"]);
        assert_eq!(tokens("O(N²)"), vec!["o", "n2"]);
        assert_eq!(tokens("ً-ٰٟ"), vec!["ٰٟ"]);
    }
    #[test]
    fn varint_roundtrip() {
        for v in [0u64, 1, 127, 128, 300, 293232, 1 << 40] {
            let mut b = Vec::new();
            put_varint(&mut b, v);
            let mut p = 0;
            assert_eq!(get_varint(&b, &mut p), Some(v));
            assert_eq!(p, b.len());
        }
    }
    #[test]
    fn intersect_sorted() {
        assert_eq!(intersect(vec![(1, 2), (1, 5), (3, 1)], &[(1, 5), (3, 1), (4, 1)]),
                   vec![(1, 5), (3, 1)]);
    }
}
