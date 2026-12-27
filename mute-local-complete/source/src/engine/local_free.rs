//! Free local model driver: talks only to a llama.cpp server on
//! 127.0.0.1 (loopback enforced). No account, no key, no money, and
//! prompt text never leaves this machine. Std only, original code.
//! Failure is labelled, never disguised as an answer.

use crate::engine::model::{Model, ModelReply, Usage};
use crate::engine::router::Route;
use std::io::{Read, Write};
use std::net::TcpStream;
use std::time::Duration;

pub struct LocalFreeModel {
    addr: String, // "127.0.0.1:PORT" only
    pub calls: usize,
    pub failures: usize,
    pub max_tokens: usize,
}

impl LocalFreeModel {
    /// Loopback only: any non-127.0.0.1 host is refused at construction.
    pub fn new(port: u16) -> Self {
        Self {
            addr: format!("127.0.0.1:{port}"),
            calls: 0,
            failures: 0,
            max_tokens: 128,
        }
    }
    pub fn is_loopback(addr: &str) -> bool {
        addr.starts_with("127.0.0.1:")
    }
}

pub fn json_escape(s: &str) -> String {
    let mut out = String::with_capacity(s.len() + 8);
    for c in s.chars() {
        match c {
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

/// Extract a JSON string field ("content") with escape handling.
pub fn json_string_field(body: &str, field: &str) -> Option<String> {
    let needle = format!("\"{field}\"");
    let start = body.find(&needle)? + needle.len();
    let rest = body[start..].trim_start();
    let rest = rest.strip_prefix(':')?.trim_start();
    let rest = rest.strip_prefix('"')?;
    let mut out = String::new();
    let mut chars = rest.chars();
    while let Some(c) = chars.next() {
        match c {
            '"' => return Some(out),
            '\\' => match chars.next()? {
                'n' => out.push('\n'),
                'r' => out.push('\r'),
                't' => out.push('\t'),
                '"' => out.push('"'),
                '\\' => out.push('\\'),
                '/' => out.push('/'),
                'u' => {
                    let hex: String = chars.by_ref().take(4).collect();
                    let mut cp = u32::from_str_radix(&hex, 16).ok()?;
                    // Surrogate pair.
                    if (0xD800..0xDC00).contains(&cp) {
                        let save: String = chars.by_ref().take(6).collect();
                        if let Some(h2) = save.strip_prefix("\\u") {
                            if let Ok(lo) = u32::from_str_radix(h2, 16) {
                                cp = 0x10000 + ((cp - 0xD800) << 10) + (lo.wrapping_sub(0xDC00));
                            }
                        }
                    }
                    out.push(char::from_u32(cp).unwrap_or('\u{FFFD}'));
                }
                _ => return None,
            },
            c => out.push(c),
        }
    }
    None
}

impl Model for LocalFreeModel {
    fn name(&self) -> &'static str {
        "local-free-qwen3.5-0.8b"
    }
    fn complete(&mut self, route: Route, prompt: &str, context_card: &str) -> ModelReply {
        self.calls += 1;
        let system = "أنت مساعد Mute. أجب بالإجابة فقط باختصار شديد، من السياق فقط إن وجد، ولا تخترع ولا تكتب مقدمة.";
        let user = if context_card.is_empty() {
            prompt.to_string()
        } else {
            format!("السياق:\n{context_card}\nالسؤال: {prompt}\nالإجابة:")
        };
        let full = format!(
            "<|im_start|>system\n{system}<|im_end|>\n<|im_start|>user\n{user}<|im_end|>\n<|im_start|>assistant\n"
        );
        let payload = format!(
            "{{\"prompt\":\"{}\",\"n_predict\":{},\"temperature\":0.0,\"stop\":[\"<|im_end|>\"]}}",
            json_escape(&full),
            self.max_tokens
        );
        let result = (|| -> Option<String> {
            let mut s = TcpStream::connect(&self.addr).ok()?;
            s.set_read_timeout(Some(Duration::from_secs(120))).ok()?;
            s.set_write_timeout(Some(Duration::from_secs(10))).ok()?;
            let req = format!(
                "POST /completion HTTP/1.1\r\nHost: {}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
                self.addr,
                payload.len(),
                payload
            );
            s.write_all(req.as_bytes()).ok()?;
            let mut resp = String::new();
            s.read_to_string(&mut resp).ok()?;
            let body = resp.split("\r\n\r\n").nth(1)?;
            json_string_field(body, "content")
        })();
        let text = match result {
            Some(t) if !t.trim().is_empty() => t.trim().to_string(),
            _ => {
                self.failures += 1;
                "[local-free unavailable] النموذج المحلي لم يرد. لم يُنفذ شيء.".to_string()
            }
        };
        let usage = Usage {
            route: Some(route),
            prompt_bytes: prompt.len(),
            context_bytes: context_card.len(),
            reply_bytes: text.len(),
            // Local free model: money cost is exactly zero. Token figure
            // stays a byte/4 estimate, labelled, not provider usage.
            est_tokens: (prompt.len() + context_card.len() + text.len()).div_ceil(4),
            cache_hit: false,
            lane: "local",
            fallback: false,
        };
        ModelReply { text, usage }
    }
}
