//! The Windows hand's entry point: one JSON-RPC object per line on stdin, one reply per line on
//! stdout, and nothing else. The brain starts this process, asks for one observation or one action,
//! and stops it; nothing here outlives the turn.

use std::io::{self, BufRead, Write};

use mute_windows_hand::handle_line;

fn main() {
    let stdin = io::stdin();
    let mut stdout = io::stdout();
    for line in stdin.lock().lines() {
        let Ok(line) = line else { break };
        if line.trim().is_empty() {
            continue;
        }
        if let Some(reply) = handle_line(&line) {
            if writeln!(stdout, "{reply}").is_err() {
                break;
            }
            let _ = stdout.flush();
        }
    }
}
