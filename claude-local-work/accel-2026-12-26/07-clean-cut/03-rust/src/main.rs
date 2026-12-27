//! CLI shell: read UTF-8 text from stdin, print one summary line.
//! `total=<tokens> distinct=<terms> checksum=<16 hex digits>`
//!
//! This is the batch boundary shape a sidecar would use (bulk text in,
//! small summary out) — never one process per small call.

use std::io::Read;
use std::process::ExitCode;

fn main() -> ExitCode {
    let args: Vec<String> = std::env::args().skip(1).collect();
    if !args.is_empty() {
        eprintln!("usage: mute-context < text   (no arguments; reads stdin)");
        return ExitCode::from(2);
    }
    let mut input = String::new();
    if let Err(e) = std::io::stdin().read_to_string(&mut input) {
        // Includes invalid UTF-8: fail closed, print no summary.
        eprintln!("error: cannot read stdin as UTF-8: {e}");
        return ExitCode::from(2);
    }
    let counts = mute_context::count_terms(&input);
    println!(
        "total={} distinct={} checksum={:016x}",
        counts.total,
        counts.distinct(),
        counts.checksum()
    );
    ExitCode::SUCCESS
}
