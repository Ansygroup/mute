//! Real HTTP driver behind the provider registry (`RegistryDriver`).
//!
//! Std-only, zero crate dependencies, original code. Two transports:
//!
//! - Plain TCP for `http://` loopback endpoints only (local mock /
//!   local servers). Plain HTTP to a non-loopback host is refused at
//!   endpoint-parse time, so a key can never travel in clear text.
//! - System `curl` for `https://` provider endpoints, because std
//!   has no TLS and hand-rolling TLS would be unsafe. The key is
//!   passed to curl inside its stdin config, never in argv (where
//!   `ps` could read it), never stored in this struct, never logged,
//!   and never put in an error value. If curl is missing, HTTPS
//!   calls fail closed and the registry falls through / answers
//!   locally, exactly like any other provider failure.
//!
//! The registry remains the safety boundary: this driver is only
//! ever called for strong explicitly-public work with a redacted
//! prompt and the capped redacted context card, one key per
//! provider from the entry's key slot (read from the environment at
//! call time; the value is not kept). Endpoint defaults below are
//! configured values to verify when the operator adds a real key,
//! not facts baked into logic. Cloudflare Workers AI has no default
//! endpoint because its URL embeds the operator's account id; the
//! operator configures it explicitly with the key.

use crate::engine::local_free::{json_escape, json_string_field};
use crate::engine::providers::{CatalogEntry, DriverError, DriverReply, RegistryDriver};
use std::collections::HashMap;
use std::io::{Read, Write};
use std::net::{TcpStream, ToSocketAddrs};
use std::process::{Command, Stdio};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Scheme {
    Http,
    Https,
}

#[derive(Clone, Debug)]
pub struct Endpoint {
    pub scheme: Scheme,
    pub host: String,
    pub port: u16,
    pub path: String,
}

fn is_loopback_host(host: &str) -> bool {
    matches!(host, "127.0.0.1" | "localhost" | "::1")
}

/// Parse and validate an endpoint URL. Refuses userinfo, fragments,
/// whitespace/control characters, unknown schemes, and plain HTTP
/// to any non-loopback host (key would leak in clear text).
pub fn parse_endpoint(url: &str) -> Result<Endpoint, &'static str> {
    if url.chars().any(|c| c.is_whitespace() || (c as u32) < 0x20) {
        return Err("endpoint_bad_characters");
    }
    let (scheme, rest) = if let Some(r) = url.strip_prefix("https://") {
        (Scheme::Https, r)
    } else if let Some(r) = url.strip_prefix("http://") {
        (Scheme::Http, r)
    } else {
        return Err("endpoint_scheme_refused");
    };
    if rest.contains('#') {
        return Err("endpoint_fragment_refused");
    }
    let (authority, path) = match rest.find('/') {
        Some(i) => (&rest[..i], &rest[i..]),
        None => (rest, "/"),
    };
    if authority.is_empty() || authority.contains('@') {
        return Err("endpoint_authority_refused");
    }
    let (host, port) = if let Some(stripped) = authority.strip_prefix('[') {
        // [ipv6] or [ipv6]:port
        let end = stripped.find(']').ok_or("endpoint_host_refused")?;
        let host = &stripped[..end];
        let port = match stripped[end + 1..].strip_prefix(':') {
            Some(p) => p.parse::<u16>().map_err(|_| "endpoint_port_refused")?,
            None if stripped.len() == end + 1 => default_port(scheme),
            None => return Err("endpoint_authority_refused"),
        };
        (host.to_string(), port)
    } else {
        match authority.rsplit_once(':') {
            Some((h, p)) => (
                h.to_string(),
                p.parse::<u16>().map_err(|_| "endpoint_port_refused")?,
            ),
            None => (authority.to_string(), default_port(scheme)),
        }
    };
    if host.is_empty()
        || !host
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | '_' | ':'))
    {
        return Err("endpoint_host_refused");
    }
    if scheme == Scheme::Http && !is_loopback_host(&host) {
        return Err("plain_http_non_loopback_refused");
    }
    Ok(Endpoint {
        scheme,
        host,
        port,
        path: path.to_string(),
    })
}

fn default_port(scheme: Scheme) -> u16 {
    match scheme {
        Scheme::Http => 80,
        Scheme::Https => 443,
    }
}

impl Endpoint {
    pub fn url(&self) -> String {
        let scheme = match self.scheme {
            Scheme::Http => "http",
            Scheme::Https => "https",
        };
        let host = if self.host.contains(':') {
            format!("[{}]", self.host)
        } else {
            self.host.clone()
        };
        if self.port == default_port(self.scheme) {
            format!("{scheme}://{host}{}", self.path)
        } else {
            format!("{scheme}://{host}:{}{}", self.port, self.path)
        }
    }
    fn host_header(&self) -> String {
        let host = if self.host.contains(':') {
            format!("[{}]", self.host)
        } else {
            self.host.clone()
        };
        if self.port == default_port(self.scheme) {
            host
        } else {
            format!("{host}:{}", self.port)
        }
    }
}

/// Configured default endpoints (OpenAI-compatible chat completions),
/// to verify against each provider when the operator adds a key.
/// Cloudflare is absent on purpose: its URL embeds the account id.
pub fn default_endpoints() -> Vec<(&'static str, &'static str)> {
    vec![
        ("groq", "https://api.groq.com/openai/v1/chat/completions"),
        (
            "nvidia-nim",
            "https://integrate.api.nvidia.com/v1/chat/completions",
        ),
        (
            "openrouter-free",
            "https://openrouter.ai/api/v1/chat/completions",
        ),
    ]
}

#[derive(Clone, Debug)]
pub struct HttpResponse {
    pub status: u16,
    /// Header names lower-cased.
    pub headers: Vec<(String, String)>,
    pub body: String,
}

impl HttpResponse {
    pub fn header(&self, name: &str) -> Option<&str> {
        self.headers
            .iter()
            .find(|(n, _)| n == name)
            .map(|(_, v)| v.as_str())
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum TransportError {
    Timeout,
    Failed,
}

/// One POST of a JSON body with an Authorization header value.
/// Implementations must not log `auth` or put it in errors.
pub trait Transport {
    fn post(
        &mut self,
        endpoint: &Endpoint,
        auth: &str,
        body: &str,
        connect_timeout: Duration,
        total_timeout: Duration,
        max_response_bytes: usize,
    ) -> Result<HttpResponse, TransportError>;
}

/// Parse a raw HTTP response (status line + headers + body).
/// `body_already_decoded` is true when the transport (curl) already
/// removed chunked framing; plain TCP passes false.
fn parse_response(raw: &[u8], body_already_decoded: bool) -> Result<HttpResponse, TransportError> {
    let mut rest = raw;
    loop {
        let (head, body) = split_head(rest).ok_or(TransportError::Failed)?;
        let head_text = std::str::from_utf8(head).map_err(|_| TransportError::Failed)?;
        let mut lines = head_text.lines();
        let status_line = lines.next().ok_or(TransportError::Failed)?;
        let status: u16 = status_line
            .split_whitespace()
            .nth(1)
            .and_then(|s| s.parse().ok())
            .ok_or(TransportError::Failed)?;
        let mut headers = Vec::new();
        for line in lines {
            if let Some((name, value)) = line.split_once(':') {
                headers.push((name.trim().to_ascii_lowercase(), value.trim().to_string()));
            }
        }
        if (100..200).contains(&status) {
            // Informational block (e.g. 100 Continue): real response follows.
            rest = body;
            continue;
        }
        let body_bytes: Vec<u8> = if body_already_decoded {
            body.to_vec()
        } else if headers
            .iter()
            .any(|(n, v)| n == "transfer-encoding" && v.to_ascii_lowercase().contains("chunked"))
        {
            dechunk(body).ok_or(TransportError::Failed)?
        } else if let Some(len) = headers
            .iter()
            .find(|(n, _)| n == "content-length")
            .and_then(|(_, v)| v.parse::<usize>().ok())
        {
            body.iter().take(len).copied().collect()
        } else {
            body.to_vec()
        };
        let body = String::from_utf8(body_bytes).map_err(|_| TransportError::Failed)?;
        return Ok(HttpResponse {
            status,
            headers,
            body,
        });
    }
}

fn split_head(raw: &[u8]) -> Option<(&[u8], &[u8])> {
    if let Some(i) = find_subslice(raw, b"\r\n\r\n") {
        Some((&raw[..i], &raw[i + 4..]))
    } else if let Some(i) = find_subslice(raw, b"\n\n") {
        Some((&raw[..i], &raw[i + 2..]))
    } else {
        None
    }
}

fn find_subslice(haystack: &[u8], needle: &[u8]) -> Option<usize> {
    haystack.windows(needle.len()).position(|w| w == needle)
}

fn dechunk(body: &[u8]) -> Option<Vec<u8>> {
    let mut out = Vec::new();
    let mut rest = body;
    loop {
        let line_end = find_subslice(rest, b"\r\n")?;
        let size_text = std::str::from_utf8(&rest[..line_end]).ok()?;
        let size = usize::from_str_radix(size_text.trim().split(';').next()?.trim(), 16).ok()?;
        rest = &rest[line_end + 2..];
        if size == 0 {
            return Some(out);
        }
        if rest.len() < size + 2 {
            return None;
        }
        out.extend_from_slice(&rest[..size]);
        rest = &rest[size + 2..]; // chunk + CRLF
    }
}

/// Plain HTTP/1.1 over TCP. Loopback endpoints only (enforced by
/// `parse_endpoint`); refuses HTTPS rather than faking TLS.
#[derive(Default)]
pub struct PlainTcpTransport;

impl Transport for PlainTcpTransport {
    fn post(
        &mut self,
        endpoint: &Endpoint,
        auth: &str,
        body: &str,
        connect_timeout: Duration,
        total_timeout: Duration,
        max_response_bytes: usize,
    ) -> Result<HttpResponse, TransportError> {
        if endpoint.scheme != Scheme::Http {
            return Err(TransportError::Failed);
        }
        let deadline = Instant::now() + total_timeout;
        let addrs: Vec<_> = (endpoint.host.as_str(), endpoint.port)
            .to_socket_addrs()
            .map_err(|_| TransportError::Failed)?
            .collect();
        if addrs.is_empty() {
            return Err(TransportError::Failed);
        }
        let mut stream = None;
        let mut last_err = TransportError::Failed;
        for addr in &addrs {
            let remaining = deadline
                .checked_duration_since(Instant::now())
                .ok_or(TransportError::Timeout)?;
            match TcpStream::connect_timeout(addr, connect_timeout.min(remaining)) {
                Ok(s) => {
                    stream = Some(s);
                    break;
                }
                Err(e) if is_timeout(&e) => last_err = TransportError::Timeout,
                Err(_) => last_err = TransportError::Failed,
            }
        }
        let mut stream = stream.ok_or(last_err)?;
        let request = format!(
            "POST {} HTTP/1.1\r\nHost: {}\r\nAuthorization: {}\r\nContent-Type: application/json\r\nAccept: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
            endpoint.path,
            endpoint.host_header(),
            auth,
            body.len(),
            body
        );
        let remaining = deadline
            .checked_duration_since(Instant::now())
            .ok_or(TransportError::Timeout)?;
        stream
            .set_write_timeout(Some(remaining))
            .map_err(|_| TransportError::Failed)?;
        stream
            .write_all(request.as_bytes())
            .map_err(|e| map_io(&e))?;
        // Raw cap: body cap plus generous header allowance.
        let raw_cap = max_response_bytes.saturating_add(65_536);
        let mut raw: Vec<u8> = Vec::new();
        let mut buf = [0u8; 8192];
        loop {
            let remaining = match deadline.checked_duration_since(Instant::now()) {
                Some(r) if !r.is_zero() => r,
                _ => return Err(TransportError::Timeout),
            };
            stream
                .set_read_timeout(Some(remaining))
                .map_err(|_| TransportError::Failed)?;
            match stream.read(&mut buf) {
                Ok(0) => break,
                Ok(n) => {
                    raw.extend_from_slice(&buf[..n]);
                    if raw.len() > raw_cap {
                        return Err(TransportError::Failed);
                    }
                }
                Err(e) => return Err(map_io(&e)),
            }
        }
        let resp = parse_response(&raw, false)?;
        if resp.body.len() > max_response_bytes {
            return Err(TransportError::Failed);
        }
        Ok(resp)
    }
}

fn is_timeout(e: &std::io::Error) -> bool {
    matches!(
        e.kind(),
        std::io::ErrorKind::TimedOut | std::io::ErrorKind::WouldBlock
    )
}

fn map_io(e: &std::io::Error) -> TransportError {
    if is_timeout(e) {
        TransportError::Timeout
    } else {
        TransportError::Failed
    }
}

/// HTTPS via the system curl binary. Key and body travel in curl's
/// stdin config only — never argv, never a file, never logged.
/// Missing curl = fail closed (registry falls through to local).
pub struct CurlTransport {
    pub program: String,
}

impl Default for CurlTransport {
    fn default() -> Self {
        Self {
            program: "curl".to_string(),
        }
    }
}

fn curl_config_escape(s: &str) -> String {
    s.replace('\\', "\\\\").replace('"', "\\\"")
}

impl Transport for CurlTransport {
    fn post(
        &mut self,
        endpoint: &Endpoint,
        auth: &str,
        body: &str,
        connect_timeout: Duration,
        total_timeout: Duration,
        max_response_bytes: usize,
    ) -> Result<HttpResponse, TransportError> {
        // The auth value and URL are embedded in a quoted config;
        // refuse anything that could break out of the quoting.
        if auth.chars().any(|c| matches!(c, '"' | '\\' | '\n' | '\r')) {
            return Err(TransportError::Failed);
        }
        let config = format!(
            "url = \"{}\"\nrequest = \"POST\"\nheader = \"Authorization: {}\"\nheader = \"Content-Type: application/json\"\nheader = \"Accept: application/json\"\nheader = \"Expect:\"\ndata-binary = \"{}\"\nmax-time = {}\nconnect-timeout = {}\ndump-header = \"-\"\nsilent\n",
            curl_config_escape(&endpoint.url()),
            curl_config_escape(auth),
            curl_config_escape(body),
            total_timeout.as_secs_f64(),
            connect_timeout.as_secs_f64(),
        );
        let mut child = Command::new(&self.program)
            .arg("-K")
            .arg("-")
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .spawn()
            .map_err(|_| TransportError::Failed)?;
        if let Some(mut stdin) = child.stdin.take() {
            // If curl died early the write fails; status check below
            // still decides the outcome.
            let _ = stdin.write_all(config.as_bytes());
        }
        let raw_cap = max_response_bytes.saturating_add(65_536) as u64;
        let mut raw: Vec<u8> = Vec::new();
        if let Some(stdout) = child.stdout.take() {
            let mut limited = stdout.take(raw_cap + 1);
            limited.read_to_end(&mut raw).map_err(|e| map_io(&e))?;
        }
        let status = child.wait().map_err(|_| TransportError::Failed)?;
        if raw.len() as u64 > raw_cap {
            let _ = child.kill();
            return Err(TransportError::Failed);
        }
        match status.code() {
            Some(0) => {}
            // curl 28 = operation timed out (connect or total).
            Some(28) => return Err(TransportError::Timeout),
            _ => return Err(TransportError::Failed),
        }
        let resp = parse_response(&raw, true)?;
        if resp.body.len() > max_response_bytes {
            return Err(TransportError::Failed);
        }
        Ok(resp)
    }
}

/// Default routing: loopback HTTP via plain TCP, HTTPS via curl.
#[derive(Default)]
pub struct AutoTransport {
    pub plain: PlainTcpTransport,
    pub curl: CurlTransport,
}

impl Transport for AutoTransport {
    fn post(
        &mut self,
        endpoint: &Endpoint,
        auth: &str,
        body: &str,
        connect_timeout: Duration,
        total_timeout: Duration,
        max_response_bytes: usize,
    ) -> Result<HttpResponse, TransportError> {
        match endpoint.scheme {
            Scheme::Http => self.plain.post(
                endpoint,
                auth,
                body,
                connect_timeout,
                total_timeout,
                max_response_bytes,
            ),
            Scheme::Https => self.curl.post(
                endpoint,
                auth,
                body,
                connect_timeout,
                total_timeout,
                max_response_bytes,
            ),
        }
    }
}

/// Parse `Retry-After`: delta-seconds or IMF-fixdate HTTP-date.
/// Capped at 24h; invalid values return `None` (registry default).
pub fn parse_retry_after_ms(value: &str, now_epoch_secs: u64) -> Option<u64> {
    let value = value.trim();
    if let Ok(secs) = value.parse::<u64>() {
        return Some(secs.saturating_mul(1000).min(86_400_000));
    }
    let epoch = parse_http_date_epoch(value)?;
    let delta = epoch.saturating_sub(now_epoch_secs);
    Some(delta.saturating_mul(1000).min(86_400_000))
}

/// IMF-fixdate, e.g. `Wed, 21 Oct 2015 07:28:00 GMT` -> epoch secs.
pub fn parse_http_date_epoch(value: &str) -> Option<u64> {
    let rest = value.split_once(", ")?.1;
    let mut parts = rest.split_whitespace();
    let day: u64 = parts.next()?.parse().ok()?;
    let month = match parts.next()? {
        "Jan" => 1,
        "Feb" => 2,
        "Mar" => 3,
        "Apr" => 4,
        "May" => 5,
        "Jun" => 6,
        "Jul" => 7,
        "Aug" => 8,
        "Sep" => 9,
        "Oct" => 10,
        "Nov" => 11,
        "Dec" => 12,
        _ => return None,
    };
    let year: i64 = parts.next()?.parse().ok()?;
    let mut hms = parts.next()?.split(':');
    let hour: u64 = hms.next()?.parse().ok()?;
    let minute: u64 = hms.next()?.parse().ok()?;
    let second: u64 = hms.next()?.parse().ok()?;
    if parts.next()? != "GMT" || day == 0 || day > 31 || hour > 23 || minute > 59 || second > 60 {
        return None;
    }
    // Days from civil date (Howard Hinnant's algorithm).
    let y = if month <= 2 { year - 1 } else { year };
    let era = if y >= 0 { y } else { y - 399 } / 400;
    let yoe = (y - era * 400) as u64;
    let mp = if month > 2 { month - 3 } else { month + 9 };
    let doy = (153 * mp + 2) / 5 + day - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    let days = era * 146_097 + doe as i64 - 719_468;
    if days < 0 {
        return None;
    }
    Some(days as u64 * 86_400 + hour * 3600 + minute * 60 + second)
}

fn json_u64_field(body: &str, field: &str) -> Option<u64> {
    let needle = format!("\"{field}\"");
    let start = body.find(&needle)? + needle.len();
    let rest = body[start..].trim_start().strip_prefix(':')?.trim_start();
    let digits: String = rest.chars().take_while(|c| c.is_ascii_digit()).collect();
    if digits.is_empty() {
        None
    } else {
        digits.parse().ok()
    }
}

/// Keys must be single-line printable tokens; anything else is
/// refused rather than risking header/config injection.
fn valid_key(key: &str) -> bool {
    !key.is_empty()
        && key.len() <= 512
        && key
            .chars()
            .all(|c| c.is_ascii_graphic() && !matches!(c, '"' | '\\'))
}

pub struct HttpDriver<T: Transport> {
    pub transport: T,
    endpoints: HashMap<&'static str, Endpoint>,
    pub connect_timeout: Duration,
    pub total_timeout: Duration,
    /// 0 = omit `max_tokens` from the request.
    pub max_tokens: u32,
    pub max_response_bytes: usize,
    pub max_request_bytes: usize,
    pub calls: usize,
}

impl HttpDriver<AutoTransport> {
    /// Driver with the configured default endpoints. Cloudflare
    /// needs `set_endpoint` with the operator's account id in the
    /// URL before it can be called; until then it fails closed.
    pub fn new() -> Self {
        Self::with_transport(AutoTransport::default()).expect("default endpoints are valid")
    }
}

impl Default for HttpDriver<AutoTransport> {
    fn default() -> Self {
        Self::new()
    }
}

impl<T: Transport> HttpDriver<T> {
    pub fn with_transport(transport: T) -> Result<Self, &'static str> {
        let mut driver = Self {
            transport,
            endpoints: HashMap::new(),
            connect_timeout: Duration::from_secs(5),
            total_timeout: Duration::from_secs(30),
            max_tokens: 512,
            max_response_bytes: 1_048_576,
            max_request_bytes: 65_536,
            calls: 0,
        };
        for (id, url) in default_endpoints() {
            driver.add_endpoint(id, url)?;
        }
        Ok(driver)
    }

    /// Register an endpoint for a provider id. A second config for
    /// the same provider is refused, mirroring one-key-per-provider.
    pub fn add_endpoint(&mut self, id: &'static str, url: &str) -> Result<(), &'static str> {
        if self.endpoints.contains_key(id) {
            return Err("duplicate_provider_config");
        }
        self.endpoints.insert(id, parse_endpoint(url)?);
        Ok(())
    }

    /// Explicit operator override (e.g. Cloudflare account URL, or
    /// a localhost mock in tests). Replaces any existing endpoint.
    pub fn set_endpoint(&mut self, id: &'static str, url: &str) -> Result<(), &'static str> {
        self.endpoints.insert(id, parse_endpoint(url)?);
        Ok(())
    }

    pub fn endpoint(&self, id: &str) -> Option<&Endpoint> {
        self.endpoints.get(id)
    }

    fn request_body(&self, entry: &CatalogEntry, prompt: &str, context_card: &str) -> String {
        let system = if context_card.is_empty() {
            "You are Mute, a helpful assistant. Answer briefly and accurately.".to_string()
        } else {
            format!(
                "You are Mute, a helpful assistant. Answer briefly and accurately.\nContext:\n{context_card}"
            )
        };
        let max_tokens = if self.max_tokens == 0 {
            String::new()
        } else {
            format!(",\"max_tokens\":{}", self.max_tokens)
        };
        format!(
            "{{\"model\":\"{}\",\"messages\":[{{\"role\":\"system\",\"content\":\"{}\"}},{{\"role\":\"user\",\"content\":\"{}\"}}]{}}}",
            json_escape(entry.model),
            json_escape(&system),
            json_escape(prompt),
            max_tokens
        )
    }
}

impl<T: Transport> RegistryDriver for HttpDriver<T> {
    fn call(
        &mut self,
        entry: &CatalogEntry,
        prompt: &str,
        context_card: &str,
    ) -> Result<DriverReply, DriverError> {
        let endpoint = self.endpoints.get(entry.id).ok_or(DriverError::Failed)?;
        // The one key for this provider, read at call time from its
        // slot; never stored, logged, or returned in an error.
        let key = std::env::var(entry.key_slot).map_err(|_| DriverError::Failed)?;
        if !valid_key(&key) {
            return Err(DriverError::Failed);
        }
        let body = self.request_body(entry, prompt, context_card);
        if body.len() > self.max_request_bytes {
            return Err(DriverError::Failed);
        }
        self.calls += 1;
        let auth = format!("Bearer {key}");
        let resp = self
            .transport
            .post(
                endpoint,
                &auth,
                &body,
                self.connect_timeout,
                self.total_timeout,
                self.max_response_bytes,
            )
            .map_err(|e| match e {
                TransportError::Timeout => DriverError::Timeout,
                TransportError::Failed => DriverError::Failed,
            })?;
        match resp.status {
            200..=299 => {
                let text = json_string_field(&resp.body, "content")
                    .filter(|t| !t.trim().is_empty())
                    .ok_or(DriverError::Failed)?;
                Ok(DriverReply {
                    text,
                    actual_model: json_string_field(&resp.body, "model")
                        .filter(|m| !m.is_empty())
                        .unwrap_or_else(|| entry.model.to_string()),
                    // Actual provider-reported usage when returned;
                    // `None` keeps the registry on labelled estimates.
                    prompt_tokens: json_u64_field(&resp.body, "prompt_tokens"),
                    completion_tokens: json_u64_field(&resp.body, "completion_tokens"),
                })
            }
            429 => {
                let now_epoch_secs = SystemTime::now()
                    .duration_since(UNIX_EPOCH)
                    .map(|d| d.as_secs())
                    .unwrap_or(0);
                Err(DriverError::RateLimited {
                    retry_after_ms: resp
                        .header("retry-after")
                        .and_then(|v| parse_retry_after_ms(v, now_epoch_secs)),
                })
            }
            408 | 504 => Err(DriverError::Timeout),
            _ => Err(DriverError::Failed),
        }
    }
}
