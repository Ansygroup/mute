//! The Windows hand's entry point: one JSON-RPC object per line on stdin, one reply per line on
//! stdout, and nothing else. The brain starts this process, asks for one observation or one action,
//! and stops it; nothing here outlives the turn.

use std::io::{self, BufRead, Write};

use mute_windows_hand::handle_line_with;
use mute_windows_hand::session::Sessions;

fn main() {
    let stdin = io::stdin();
    let mut stdout = io::stdout();
    // The one owner of the session manager. It is not thread-safe, and this loop is the only thread
    // that touches it; a second thread would need a lock around it.
    let mut sessions = Sessions::new();
    for line in stdin.lock().lines() {
        let Ok(line) = line else { break };
        if line.trim().is_empty() {
            continue;
        }
        if let Some(reply) = handle_line_with(&mut sessions, &line) {
            if writeln!(stdout, "{reply}").is_err() {
                break;
            }
            let _ = stdout.flush();
        }
    }
}
