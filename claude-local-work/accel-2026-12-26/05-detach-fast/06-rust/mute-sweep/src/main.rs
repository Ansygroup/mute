//! mute-sweep CLI: walk a directory tree (read-only) and count literal
//! pattern occurrences per file. JSON on stdout, diagnostics on stderr.
//!
//! Usage:
//!   mute-sweep --root DIR [--pattern TEXT]... [--word-pattern TEXT]...
//!              [--exclude-dir NAME]... [--jobs N]
//!
//! Fail-closed: any unreadable file aborts with a non-zero exit and no
//! JSON, so a partial count is never mistaken for a complete one.
//! Symlinks are never followed; they are counted and reported.

use mute_sweep::{is_binary, Counter, Pattern};
use std::path::{Path, PathBuf};
use std::process::ExitCode;

struct Args {
    root: PathBuf,
    patterns: Vec<(String, bool)>, // (text, word)
    exclude_dirs: Vec<String>,
    jobs: usize,
}

fn parse_args() -> Result<Args, String> {
    let mut root: Option<PathBuf> = None;
    let mut patterns: Vec<(String, bool)> = Vec::new();
    let mut exclude_dirs: Vec<String> = Vec::new();
    let mut jobs: usize = std::thread::available_parallelism()
        .map(|n| n.get())
        .unwrap_or(1)
        .min(8);
    let mut it = std::env::args().skip(1);
    while let Some(arg) = it.next() {
        let mut value = |name: &str| {
            it.next()
                .ok_or_else(|| format!("{name} requires a value"))
        };
        match arg.as_str() {
            "--root" => root = Some(PathBuf::from(value("--root")?)),
            "--pattern" => patterns.push((value("--pattern")?, false)),
            "--word-pattern" => patterns.push((value("--word-pattern")?, true)),
            "--exclude-dir" => exclude_dirs.push(value("--exclude-dir")?),
            "--jobs" => {
                jobs = value("--jobs")?
                    .parse()
                    .map_err(|_| "--jobs must be a positive integer".to_string())?;
                if jobs == 0 {
                    return Err("--jobs must be at least 1".to_string());
                }
            }
            other => return Err(format!("unknown argument: {other}")),
        }
    }
    let root = root.ok_or("missing --root DIR")?;
    if patterns.is_empty() {
        return Err("at least one --pattern or --word-pattern is required".to_string());
    }
    Ok(Args {
        root,
        patterns,
        exclude_dirs,
        jobs,
    })
}

fn json_escape(s: &str) -> String {
    let mut out = String::with_capacity(s.len() + 2);
    for ch in s.chars() {
        match ch {
            '"' => out.push_str("\\\""),
            '\\' => out.push_str("\\\\"),
            '\n' => out.push_str("\\n"),
            '\r' => out.push_str("\\r"),
            '\t' => out.push_str("\\t"),
            c if (c as u32) < 0x20 => out.push_str(&format!("\\u{:04x}", c as u32)),
            c => out.push(c),
        }
    }
    out
}

struct FileHit {
    rel: String,
    counts: Vec<u64>,
}

/// Collect candidate files (sorted, symlinks counted not followed).
fn collect(
    dir: &Path,
    exclude_dirs: &[String],
    files: &mut Vec<PathBuf>,
    symlinks: &mut u64,
) -> Result<(), String> {
    let mut entries: Vec<PathBuf> = std::fs::read_dir(dir)
        .map_err(|e| format!("cannot read dir {}: {e}", dir.display()))?
        .map(|e| e.map(|e| e.path()))
        .collect::<Result<_, _>>()
        .map_err(|e| format!("cannot list dir {}: {e}", dir.display()))?;
    entries.sort();
    for path in entries {
        let meta = std::fs::symlink_metadata(&path)
            .map_err(|e| format!("cannot stat {}: {e}", path.display()))?;
        if meta.file_type().is_symlink() {
            *symlinks += 1;
        } else if meta.is_dir() {
            let name = path
                .file_name()
                .map(|n| n.to_string_lossy().into_owned())
                .unwrap_or_default();
            if !exclude_dirs.iter().any(|x| x == &name) {
                collect(&path, exclude_dirs, files, symlinks)?;
            }
        } else if meta.is_file() {
            files.push(path);
        }
    }
    Ok(())
}

/// Scan a chunk of files; returns (hits, scanned, binary_skipped).
fn scan_chunk(
    files: &[PathBuf],
    root: &Path,
    counter: &Counter,
) -> Result<(Vec<FileHit>, u64, u64), String> {
    let mut hits = Vec::new();
    let (mut scanned, mut binary) = (0u64, 0u64);
    for path in files {
        let data =
            std::fs::read(path).map_err(|e| format!("cannot read {}: {e}", path.display()))?;
        if is_binary(&data) {
            binary += 1;
            continue;
        }
        scanned += 1;
        let counts = counter.count(&data);
        if counts.iter().any(|&c| c > 0) {
            let rel = path
                .strip_prefix(root)
                .unwrap_or(path)
                .to_string_lossy()
                .replace('\\', "/");
            hits.push(FileHit { rel, counts });
        }
    }
    Ok((hits, scanned, binary))
}

fn run() -> Result<String, String> {
    let args = parse_args()?;
    let patterns: Vec<Pattern> = args
        .patterns
        .iter()
        .map(|(t, w)| Pattern::new(t, *w))
        .collect::<Result<_, _>>()?;
    let counter = Counter::new(patterns);
    let mut files: Vec<PathBuf> = Vec::new();
    let mut symlinks = 0u64;
    collect(&args.root, &args.exclude_dirs, &mut files, &mut symlinks)?;
    // Parallel scan over deterministic chunks; output is sorted afterwards,
    // so results are identical for any --jobs value.
    let jobs = args.jobs.min(files.len().max(1));
    let chunk = files.len().div_ceil(jobs).max(1);
    let parts: Vec<Result<(Vec<FileHit>, u64, u64), String>> = std::thread::scope(|scope| {
        let handles: Vec<_> = files
            .chunks(chunk)
            .map(|part| scope.spawn(|| scan_chunk(part, &args.root, &counter)))
            .collect();
        handles
            .into_iter()
            .map(|h| h.join().unwrap_or_else(|_| Err("scan thread panicked".to_string())))
            .collect()
    });
    let mut hits: Vec<FileHit> = Vec::new();
    let mut stats = (0u64, 0u64, symlinks);
    for part in parts {
        let (mut part_hits, scanned, binary) = part?;
        hits.append(&mut part_hits);
        stats.0 += scanned;
        stats.1 += binary;
    }
    hits.sort_by(|a, b| a.rel.cmp(&b.rel));

    let mut totals = vec![0u64; args.patterns.len()];
    for hit in &hits {
        for (i, c) in hit.counts.iter().enumerate() {
            totals[i] += c;
        }
    }
    let mut out = String::new();
    out.push_str("{\"patterns\":[");
    for (i, (text, word)) in args.patterns.iter().enumerate() {
        if i > 0 {
            out.push(',');
        }
        out.push_str(&format!(
            "{{\"text\":\"{}\",\"word\":{},\"total\":{}}}",
            json_escape(text),
            word,
            totals[i]
        ));
    }
    out.push_str(&format!(
        "],\"files_scanned\":{},\"binary_skipped\":{},\"symlinks_skipped\":{},\"files\":[",
        stats.0, stats.1, stats.2
    ));
    for (i, hit) in hits.iter().enumerate() {
        if i > 0 {
            out.push(',');
        }
        let counts: Vec<String> = hit.counts.iter().map(|c| c.to_string()).collect();
        out.push_str(&format!(
            "{{\"path\":\"{}\",\"counts\":[{}]}}",
            json_escape(&hit.rel),
            counts.join(",")
        ));
    }
    out.push_str("]}\n");
    Ok(out)
}

fn main() -> ExitCode {
    match run() {
        Ok(json) => {
            print!("{json}");
            ExitCode::SUCCESS
        }
        Err(msg) => {
            eprintln!("mute-sweep: {msg}");
            ExitCode::from(2)
        }
    }
}
