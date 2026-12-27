// Original std-only Rust planning kernel. Line protocol on stdin/stdout:
//   PLAN\t<channel>\t<text with \t and \n escaped as spaces>
//   -> route \t risk(0|1) \t fnv1a64-hex \t normalized-bytes
// It plans only; it never executes, sends, pays or publishes.
use std::io::{BufRead, Write};

fn normalize(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for c in s.chars() {
        match c {
            '\u{200b}'..='\u{200f}' | '\u{202a}'..='\u{202e}' | '\u{2060}' | '\u{feff}' => {}
            'إ' | 'أ' | 'آ' => out.push('ا'),
            'ى' => out.push('ي'),
            'ة' => out.push('ه'),
            c if c.is_whitespace() => {
                if !out.ends_with(' ') && !out.is_empty() { out.push(' '); }
            }
            c => out.extend(c.to_lowercase()),
        }
    }
    out.trim().to_string()
}

fn fnv(s: &str) -> u64 {
    let mut h: u64 = 0xcbf29ce484222325;
    for b in s.bytes() { h ^= b as u64; h = h.wrapping_mul(0x100000001b3); }
    h
}

const RISK: &[&str] = &["ادفع","حول","اشتري","انشر","نشر","pay","payment","buy","publish","transfer","checkout"];

fn plan(channel: &str, text: &str) -> (String, bool, u64, usize) {
    let n = normalize(text);
    let risk = RISK.iter().any(|w| n.contains(w));
    let route = if risk { "legacy-approval" }
        else if n.len() < 24 { "small" }
        else if channel == "whatsapp" || channel == "telegram" { "kernel" }
        else { "legacy" };
    (route.to_string(), risk, fnv(&n), n.len())
}

fn main() {
    let stdin = std::io::stdin();
    let mut out = std::io::stdout().lock();
    for line in stdin.lock().lines() {
        let Ok(line) = line else { break };
        let mut parts = line.splitn(3, '\t');
        if parts.next() != Some("PLAN") { continue; }
        let channel = parts.next().unwrap_or("");
        let text = parts.next().unwrap_or("");
        let (route, risk, h, bytes) = plan(channel, text);
        let _ = writeln!(out, "{}\t{}\t{:016x}\t{}", route, risk as u8, h, bytes);
        let _ = out.flush();
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test] fn zero_width_risk_is_seen() {
        let (_, risk, _, _) = plan("whatsapp", "اد\u{200b}فع دلوقتي");
        assert!(risk);
    }
    #[test] fn arabic_fold() { assert_eq!(normalize("إيه الأخبار؟"), "ايه الاخبار؟"); }
    #[test] fn short_is_small() { assert_eq!(plan("telegram", "تمام").0, "small"); }
}
