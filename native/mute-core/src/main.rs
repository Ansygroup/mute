//! mute-core CLI, protocol `mute-core/1`.
//!
//! Contract (stable; TypeScript shim in src/server/native-core.ts):
//! - exit 0: accepted / answered; exit 2: rejected (policy/digest/policy
//!   deny); exit 3: usage or I/O error. Rejection is never exit 0 with a
//!   warning, and acceptance is never printed for a rejected input.
//! - stdout is machine-readable lines only; reasons are fixed tokens,
//!   never echoes of payloads, paths beyond what the caller passed, or
//!   secret material. Diagnostics go to stderr.
//! - No network, no environment reads, no config files. Arguments and
//!   stdin are the whole input, which keeps the sandbox story trivial:
//!   the caller can run this with no filesystem access except the one
//!   artifact path handed to `verify-update --path`.
//!
//! Subcommands:
//!   version
//!   hash                                   stdin bytes -> hex digest
//!   verify-update --current V --version V --platform P --file NAME
//!                 --bytes N --sha256 HEX --source HEX40 --signing MODE
//!                 [--installed-sha256 HEX] [--path PATH]
//!       -> `ok metadata` (no --path) or `ok file`; reject -> `reject <reason>`
//!   ledger-hash --prev HEX --seq N --at MS --kind K --source S
//!               stdin = payload -> hex entry hash
//!   ledger-anchor-batch --prev HEX --seq N
//!               stdin = records `<atMs> <kind> <source> <payloadLen>\n`
//!               followed by exactly payloadLen payload bytes, repeated
//!               -> one `<seq> <hex>` line per entry, in order.
//!               All-or-nothing: any malformed record rejects the whole
//!               batch (`reject <reason>`, exit 2) with NO hash lines, so
//!               a caller can never mark a prefix done from a failure.
//!               Hashes are byte-identical to sequential ledger-hash.
//!   policy --tool NAME --sources owner,web -> `allow|confirm|deny`
//!   search --query TEXT [--top N]          stdin lines `id<TAB>text`
//!       -> one `id<TAB>score` line per hit, best first
//!   bench-hash FILE RECORD ROUNDS          -> `ms=<n> head=<hex>`

use mute_core::ledger::{
    anchor_batch, check_sensitive, entry_hash, Action, BatchEntry, Kind, Source, Sources,
    MAX_BATCH_ENTRIES, MAX_BATCH_PAYLOAD, MAX_PAYLOAD,
};
use mute_core::search::Index;
use mute_core::sha256::{parse_hex, to_hex, Sha256};
use mute_core::update::{verify_file, verify_manifest, Manifest, Platform};
use std::io::Read;
use std::process::ExitCode;

fn usage() -> ExitCode {
    eprintln!(
        "usage: mute-core <version|hash|verify-update|ledger-hash|ledger-anchor-batch|policy|search|bench-hash> [args]"
    );
    ExitCode::from(3)
}

fn arg(args: &[String], name: &str) -> Option<String> {
    args.windows(2).find(|w| w[0] == name).map(|w| w[1].clone())
}

fn read_stdin(limit: usize) -> Option<Vec<u8>> {
    let mut buf = Vec::new();
    let mut stdin = std::io::stdin().lock();
    let mut chunk = [0u8; 16 * 1024];
    loop {
        match stdin.read(&mut chunk) {
            Ok(0) => break,
            Ok(n) => {
                if buf.len() + n > limit {
                    return None;
                }
                buf.extend_from_slice(&chunk[..n]);
            }
            Err(_) => return None,
        }
    }
    Some(buf)
}

/// Strict batch framing parser. Returns entries borrowing `raw`, or a
/// fixed reject token. Any deviation — bad header, unknown kind/source,
/// oversized or truncated payload, trailing bytes, too many entries —
/// rejects the whole batch; there is no resync or partial parse.
fn parse_batch<'a>(raw: &'a [u8]) -> Result<Vec<BatchEntry<'a>>, &'static str> {
    let mut entries = Vec::new();
    let mut rest = raw;
    while !rest.is_empty() {
        if entries.len() >= MAX_BATCH_ENTRIES {
            return Err("batch-too-large");
        }
        let nl = rest
            .iter()
            .take(129)
            .position(|b| *b == b'\n')
            .ok_or("bad-batch-input")?;
        let header = std::str::from_utf8(&rest[..nl]).map_err(|_| "bad-batch-input")?;
        let mut fields = header.split(' ');
        let (at, kind, source, len) = (fields.next(), fields.next(), fields.next(), fields.next());
        if fields.next().is_some() {
            return Err("bad-batch-input");
        }
        let (Some(at), Some(kind), Some(source), Some(len)) = (at, kind, source, len) else {
            return Err("bad-batch-input");
        };
        let at_ms: i64 = at.parse().map_err(|_| "bad-batch-input")?;
        let kind = Kind::parse(kind).ok_or("bad-batch-input")?;
        let source = Source::parse(source).ok_or("bad-batch-input")?;
        // Canonical decimal only: no sign, no leading zeros, no spaces.
        if len.is_empty()
            || !len.bytes().all(|b| b.is_ascii_digit())
            || (len.len() > 1 && len.starts_with('0'))
        {
            return Err("bad-batch-input");
        }
        let len: usize = len.parse().map_err(|_| "bad-batch-input")?;
        if len > MAX_PAYLOAD {
            return Err("batch-too-large");
        }
        let body = &rest[nl + 1..];
        if body.len() < len {
            return Err("bad-batch-input");
        }
        entries.push(BatchEntry {
            at_ms,
            kind,
            source,
            payload: &body[..len],
        });
        rest = &body[len..];
    }
    if entries.is_empty() {
        return Err("empty-batch");
    }
    Ok(entries)
}

fn main() -> ExitCode {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let Some(cmd) = args.first().map(|s| s.as_str()) else {
        return usage();
    };
    match cmd {
        "version" => {
            println!("{}", mute_core::PROTOCOL);
            ExitCode::SUCCESS
        }
        "hash" => {
            // Streaming, unbounded: hashing is the one job where the
            // input size is the caller's business.
            let mut hasher = Sha256::new();
            let mut stdin = std::io::stdin().lock();
            let mut chunk = [0u8; 64 * 1024];
            loop {
                match stdin.read(&mut chunk) {
                    Ok(0) => break,
                    Ok(n) => hasher.update(&chunk[..n]),
                    Err(_) => return ExitCode::from(3),
                }
            }
            println!("{}", to_hex(&hasher.finalize()));
            ExitCode::SUCCESS
        }
        "verify-update" => {
            let (
                Some(current),
                Some(version),
                Some(platform),
                Some(file),
                Some(bytes),
                Some(digest),
                Some(source),
                Some(signing),
            ) = (
                arg(&args, "--current"),
                arg(&args, "--version"),
                arg(&args, "--platform"),
                arg(&args, "--file"),
                arg(&args, "--bytes"),
                arg(&args, "--sha256"),
                arg(&args, "--source"),
                arg(&args, "--signing"),
            )
            else {
                return usage();
            };
            let Some(platform) = Platform::parse(&platform) else {
                println!("reject bad-platform");
                return ExitCode::from(2);
            };
            let Ok(bytes) = bytes.parse::<u64>() else {
                println!("reject bad-bytes");
                return ExitCode::from(2);
            };
            let installed = arg(&args, "--installed-sha256");
            let manifest = Manifest {
                current_version: &current,
                version: &version,
                platform,
                file: &file,
                bytes,
                sha256_hex: &digest,
                source_hex: &source,
                signing: &signing,
                installed_sha256_hex: installed.as_deref(),
            };
            match verify_manifest(&manifest) {
                Ok(expected) => match arg(&args, "--path") {
                    None => {
                        println!("ok metadata");
                        ExitCode::SUCCESS
                    }
                    Some(path) => {
                        match verify_file(std::path::Path::new(&path), bytes, &expected) {
                            Ok(()) => {
                                println!("ok file");
                                ExitCode::SUCCESS
                            }
                            Err(reject) => {
                                println!("reject {}", reject.reason());
                                ExitCode::from(2)
                            }
                        }
                    }
                },
                Err(reject) => {
                    println!("reject {}", reject.reason());
                    ExitCode::from(2)
                }
            }
        }
        "ledger-hash" => {
            let (Some(prev), Some(seq), Some(at), Some(kind), Some(source)) = (
                arg(&args, "--prev"),
                arg(&args, "--seq"),
                arg(&args, "--at"),
                arg(&args, "--kind"),
                arg(&args, "--source"),
            ) else {
                return usage();
            };
            let (Some(prev), Ok(seq), Ok(at), Some(kind), Some(source)) = (
                parse_hex::<32>(&prev),
                seq.parse::<u64>(),
                at.parse::<i64>(),
                Kind::parse(&kind),
                Source::parse(&source),
            ) else {
                println!("reject bad-ledger-input");
                return ExitCode::from(2);
            };
            let Some(payload) = read_stdin(mute_core::ledger::MAX_PAYLOAD) else {
                println!("reject payload-too-large");
                return ExitCode::from(2);
            };
            match entry_hash(&prev, seq, at, kind, source, &payload) {
                Some(hash) => {
                    println!("{}", to_hex(&hash));
                    ExitCode::SUCCESS
                }
                None => {
                    println!("reject payload-too-large");
                    ExitCode::from(2)
                }
            }
        }
        "ledger-anchor-batch" => {
            let (Some(prev), Some(seq)) = (arg(&args, "--prev"), arg(&args, "--seq")) else {
                return usage();
            };
            let (Some(prev), Ok(seq)) = (parse_hex::<32>(&prev), seq.parse::<u64>()) else {
                println!("reject bad-ledger-input");
                return ExitCode::from(2);
            };
            // Payload cap plus worst-case headers; anything larger is a
            // reject, never a truncated anchor.
            let limit = MAX_BATCH_PAYLOAD + MAX_BATCH_ENTRIES * 129;
            let Some(raw) = read_stdin(limit) else {
                println!("reject batch-too-large");
                return ExitCode::from(2);
            };
            let entries = match parse_batch(&raw) {
                Ok(entries) => entries,
                Err(reason) => {
                    println!("reject {reason}");
                    return ExitCode::from(2);
                }
            };
            match anchor_batch(&prev, seq, &entries) {
                Some(hashes) => {
                    // Printed only after the whole batch succeeded.
                    let mut out = String::new();
                    for (i, hash) in hashes.iter().enumerate() {
                        out.push_str(&format!("{} {}\n", seq + i as u64, to_hex(hash)));
                    }
                    print!("{out}");
                    ExitCode::SUCCESS
                }
                None => {
                    println!("reject batch-too-large");
                    ExitCode::from(2)
                }
            }
        }
        "policy" => {
            let (Some(tool), Some(sources)) = (arg(&args, "--tool"), arg(&args, "--sources"))
            else {
                return usage();
            };
            // Unknown source tokens fail closed to deny, not to a
            // smaller, more permissive set.
            let decision = match Sources::parse_list(&sources) {
                Some(set) => check_sensitive(Action::classify(&tool), set),
                None => mute_core::ledger::Decision::Deny,
            };
            println!("{}", decision.as_str());
            if decision == mute_core::ledger::Decision::Deny {
                ExitCode::from(2)
            } else {
                ExitCode::SUCCESS
            }
        }
        "search" => {
            let Some(query) = arg(&args, "--query") else {
                return usage();
            };
            let top = arg(&args, "--top")
                .and_then(|v| v.parse::<usize>().ok())
                .unwrap_or(10)
                .min(100);
            // Corpus cap: 64 MiB of TSV over stdin. Note/episode-sized
            // corpora only; full history stays in Postgres.
            let Some(raw) = read_stdin(64 * 1024 * 1024) else {
                eprintln!("search corpus too large");
                return ExitCode::from(3);
            };
            let Ok(text) = String::from_utf8(raw) else {
                eprintln!("search corpus is not UTF-8");
                return ExitCode::from(3);
            };
            let docs: Vec<(&str, &str)> = text
                .lines()
                .filter_map(|line| line.split_once('\t'))
                .filter(|(id, _)| !id.is_empty() && id.len() <= 256)
                .collect();
            let index = Index::build(docs);
            if index.truncated_docs() > 0 {
                eprintln!("truncated_docs={}", index.truncated_docs());
            }
            for hit in index.search(&query, top) {
                println!("{}\t{:.6}", hit.id, hit.score);
            }
            ExitCode::SUCCESS
        }
        "bench-hash" => {
            // Bench only: chain-hash FILE in RECORD-sized records for
            // ROUNDS rounds, same framing as bench/equivalent.mjs, so the
            // three implementations must agree on `head`.
            let (Some(file), Some(record), Some(rounds)) = (args.get(1), args.get(2), args.get(3))
            else {
                return usage();
            };
            let (Ok(record), Ok(rounds)) = (record.parse::<usize>(), rounds.parse::<u64>()) else {
                return usage();
            };
            let Ok(data) = std::fs::read(file) else {
                return ExitCode::from(3);
            };
            if record == 0 || data.is_empty() {
                return usage();
            }
            let start = std::time::Instant::now();
            let mut prev = [0u8; 32];
            let mut seq: u64 = 0;
            for _ in 0..rounds {
                for chunk in data.chunks(record) {
                    let mut h = Sha256::new();
                    h.update(&prev);
                    h.update(&seq.to_le_bytes());
                    h.update(&(chunk.len() as u32).to_le_bytes());
                    h.update(chunk);
                    prev = h.finalize();
                    seq += 1;
                }
            }
            println!("ms={} head={}", start.elapsed().as_millis(), to_hex(&prev));
            ExitCode::SUCCESS
        }
        _ => usage(),
    }
}
