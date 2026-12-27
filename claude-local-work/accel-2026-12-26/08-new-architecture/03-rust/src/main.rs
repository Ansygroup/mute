//! CLI batch boundary for mute-pack.
//!
//! stdin (UTF-8):
//!   line 1: approximate token budget (unsigned integer)
//!   line 2: query text
//!   then chunks separated by a line containing exactly `===DOC===`
//!   (text before the first separator is chunk 0; ids are sequential)
//! stdout: one `pick id=<n> score=<n> tokens=<n>` per pick, then
//!   `picked=<n> total_tokens=<n> checksum=<16 hex>`
//! Invalid UTF-8, a bad budget line, or extra arguments: exit 2,
//! no summary (fail-closed).

use std::io::Read;
use std::process::ExitCode;

fn main() -> ExitCode {
    if std::env::args().len() != 1 {
        eprintln!("usage: mute-pack < batch.txt");
        return ExitCode::from(2);
    }
    let mut input = String::new();
    if std::io::stdin().read_to_string(&mut input).is_err() {
        eprintln!("error: stdin is not valid UTF-8");
        return ExitCode::from(2);
    }
    // Slice the input in place: no per-chunk copies of the batch.
    let (budget_line, rest) = match input.split_once('\n') {
        Some(pair) => pair,
        None => (input.as_str(), ""),
    };
    let budget: u64 = match budget_line.trim().parse() {
        Ok(b) => b,
        Err(_) => {
            eprintln!("error: first line must be the token budget");
            return ExitCode::from(2);
        }
    };
    let (query, body) = match rest.split_once('\n') {
        Some(pair) => pair,
        None => (rest, ""),
    };
    let mut refs: Vec<&str> = Vec::new();
    let body = match body.strip_prefix("===DOC===\n") {
        Some(stripped) => {
            refs.push("");
            stripped
        }
        None => body,
    };
    refs.extend(body.split("\n===DOC===\n"));
    if let Some(last) = refs.last_mut() {
        if let Some(stripped) = last.strip_suffix("\n===DOC===") {
            *last = stripped;
            refs.push("");
        }
    }
    let picks = mute_pack::pack_texts(query, &refs, budget);
    let mut total = 0u64;
    for p in &picks {
        println!("pick id={} score={} tokens={}", p.id, p.score, p.tokens);
        total += p.tokens;
    }
    println!(
        "picked={} total_tokens={} checksum={:016x}",
        picks.len(),
        total,
        mute_pack::picks_checksum(&picks)
    );
    ExitCode::SUCCESS
}
